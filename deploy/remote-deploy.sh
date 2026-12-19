#!/bin/sh
# Server side of the deploy. Installed once at /server/services/biramail/deploy.sh
# and bound to the CI deploy key as a forced command in root's authorized_keys:
#
#   command="/server/services/biramail/deploy.sh",restrict ssh-ed25519 AAAA... biramail-deploy
#
# so that key can do nothing but this. The workflow runs `ssh host deploy <sha>`
# and sends on stdin: one line with a short-lived GHCR token, then the
# docker-compose.yml from the commit being deployed.
#
# On a failed start it puts the previous compose file and tag back.
#
# Install layout: when .env has COMPOSE_FILE (the folder was written by `biramail setup`, see
# install/README.md), the compose file on stdin is ignored. The script installs the
# `biramail` host command from the new image and runs `biramail update --tag <sha>`, which
# takes the compose files from the image and rolls back on its own.
set -eu

DIR=/server/services/biramail
cd "$DIR"

# shellcheck disable=SC2086
set -- ${SSH_ORIGINAL_COMMAND:-}
if [ "$#" -ne 2 ] || [ "$1" != deploy ]; then
  echo "usage: deploy <40-char git sha>" >&2
  exit 2
fi
TAG=$2
case "$TAG" in
  *[!0-9a-f]*) echo "bad tag" >&2; exit 2 ;;
esac
[ "${#TAG}" -eq 40 ] || { echo "bad tag" >&2; exit 2; }

for f in app.env db.env .env; do
  [ -f "$f" ] || { echo "missing $DIR/$f (run server-setup.sh first)" >&2; exit 1; }
done

# Old images of this project (also those built before the repository was renamed).
prune_images() {
  for src in https://github.com/batuyilmazer/biramail https://github.com/batuyilmazer/birapizza-mail; do
    docker image prune -f --filter "label=org.opencontainers.image.source=$src" --filter "until=168h" >/dev/null || true
  done
}

exec 9>"$DIR/.deploy.lock"
flock -n 9 || { echo "another deploy is running" >&2; exit 1; }

IFS= read -r GHCR_TOKEN
cat > docker-compose.yml.new
[ -s docker-compose.yml.new ] || { echo "empty compose file" >&2; exit 1; }

if grep -q '^COMPOSE_FILE=' .env; then
  rm -f docker-compose.yml.new
  IMAGE=$(sed -n 's/^BIRAMAIL_IMAGE=//p' .env | tail -n 1)
  IMAGE=${IMAGE:-ghcr.io/batuyilmazer/biramail}
  LOGIN_CFG=$(mktemp -d)
  trap 'rm -rf "$LOGIN_CFG"' EXIT
  printf '%s' "$GHCR_TOKEN" | DOCKER_CONFIG=$LOGIN_CFG docker login ghcr.io -u github-actions --password-stdin >/dev/null
  echo "pulling $TAG"
  DOCKER_CONFIG=$LOGIN_CFG docker pull -q "$IMAGE:$TAG" >/dev/null
  # The host command of the version being deployed.
  docker run --rm --entrypoint cat "$IMAGE:$TAG" /app/install/biramail > /usr/local/bin/biramail.new
  [ -s /usr/local/bin/biramail.new ] || { echo "no biramail command in $IMAGE:$TAG" >&2; exit 1; }
  chmod 755 /usr/local/bin/biramail.new
  mv /usr/local/bin/biramail.new /usr/local/bin/biramail
  echo "starting $TAG"
  if DOCKER_CONFIG=$LOGIN_CFG /usr/local/bin/biramail --dir "$DIR" update --tag "$TAG"; then
    echo "deployed $TAG"
    prune_images
    exit 0
  fi
  docker compose logs --tail 80 app >&2 || true
  exit 1
fi

PREV_TAG=$(sed -n 's/^BIRAMAIL_TAG=//p' .env)
[ -f docker-compose.yml ] && cp docker-compose.yml docker-compose.yml.prev

set_tag() {
  if grep -q '^BIRAMAIL_TAG=' .env; then
    sed -i "s/^BIRAMAIL_TAG=.*/BIRAMAIL_TAG=$1/" .env
  else
    echo "BIRAMAIL_TAG=$1" >> .env
  fi
}

LOGIN_CFG=$(mktemp -d)
trap 'rm -rf "$LOGIN_CFG"' EXIT
printf '%s' "$GHCR_TOKEN" | DOCKER_CONFIG=$LOGIN_CFG docker login ghcr.io -u github-actions --password-stdin >/dev/null

mv docker-compose.yml.new docker-compose.yml
set_tag "$TAG"
docker compose config -q

echo "pulling $TAG"
DOCKER_CONFIG=$LOGIN_CFG docker compose pull app

echo "starting $TAG"
if docker compose up -d --wait --wait-timeout 180 --remove-orphans; then
  echo "deployed $TAG (previous: ${PREV_TAG:-none})"
  prune_images
  exit 0
fi

echo "start failed, last app logs:" >&2
docker compose logs --tail 80 app >&2 || true
if [ -n "$PREV_TAG" ]; then
  echo "rolling back to $PREV_TAG" >&2
  [ -f docker-compose.yml.prev ] && mv docker-compose.yml.prev docker-compose.yml
  set_tag "$PREV_TAG"
  docker compose up -d --wait --wait-timeout 180 --remove-orphans >&2 || echo "ROLLBACK FAILED" >&2
fi
exit 1
