#!/bin/sh
# One-time switch of a server set up with this folder (deploy/docker-compose.yml, sent by the
# deploy workflow) to the generic install layout (install/, the `biramail` command).
#
#   sh migrate-to-install-layout.sh [DIR]        DIR defaults to /server/services/biramail
#   sh migrate-to-install-layout.sh --check [DIR] only write the new files into a temp copy and
#                                                 print the resulting app config; change nothing
#
# Run it as root after the release that ships install/ is deployed, so the running image has
# the compose templates. It keeps app.env and db.env as they are, writes a new .env with the
# install layout's keys (old keys mapped: BIRAMAIL_HOST -> API_HOST, MAIL_HTTP_HOST ->
# MAIL_HOST, DISCOVERY_RULE -> TRAEFIK_DISCOVERY_RULE), keeps the existing volume names
# (VOLUME_PREFIX=biramail-) and the Traefik setup, then recreates the containers. The old
# files go to pre-install-layout-<time>/; on a failed start they are put back.
#
# Afterwards replace deploy.sh with the new deploy/remote-deploy.sh, which sees COMPOSE_FILE
# in .env and deploys with `biramail update`.
set -eu

CHECK=""
[ "${1:-}" = --check ] && { CHECK=yes; shift; }
DIR=${1:-/server/services/biramail}
IMAGE_DEFAULT=ghcr.io/batuyilmazer/birapizza-mail

die() { printf 'migrate: %s\n' "$*" >&2; exit 1; }
say() { printf 'migrate: %s\n' "$*" >&2; }
get() { sed -n "s/^$1=//p" "$2" | tail -n 1; }

cd "$DIR"
for f in .env app.env db.env docker-compose.yml; do [ -f "$f" ] || die "missing $DIR/$f"; done
grep -q '^COMPOSE_FILE=' .env && die "$DIR already uses the install layout (COMPOSE_FILE in .env)"

TAG=$(get BIRAMAIL_TAG .env)
[ -n "$TAG" ] || die "BIRAMAIL_TAG is not set in .env"
IMAGE=$(get BIRAMAIL_IMAGE .env); IMAGE=${IMAGE:-$IMAGE_DEFAULT}
API_HOST=$(get BIRAMAIL_HOST .env)
[ -n "$API_HOST" ] || die "BIRAMAIL_HOST is not set in .env"
MAIL_HOST=$(get MAIL_HTTP_HOST .env); MAIL_HOST=${MAIL_HOST:-$API_HOST}
MAIL_DOMAIN=$(get MAIL_BASE_DOMAIN app.env)
[ -n "$MAIL_DOMAIN" ] || die "MAIL_BASE_DOMAIN is not set in app.env"
ACME_DIR=$(get TRAEFIK_ACME_DIR .env)
[ -n "$ACME_DIR" ] || die "TRAEFIK_ACME_DIR is not set in .env (the certs service needs it)"
ENTRYPOINT=$(get TRAEFIK_ENTRYPOINT .env); ENTRYPOINT=${ENTRYPOINT:-https}
# The old layout served the discovery hosts only when DISCOVERY_RULE was set; keep that.
DISCOVERY=$(get DISCOVERY_RULE .env); DISCOVERY=${DISCOVERY:-'PathPrefix(`/__discovery-off__`)'}
IPV6=true
grep -q 'enable_ipv6: true' docker-compose.yml || IPV6=false

docker image inspect "$IMAGE:$TAG" >/dev/null 2>&1 || die "image $IMAGE:$TAG is not on this host"
docker run --rm --entrypoint test "$IMAGE:$TAG" -f /app/install/docker-compose.yml ||
  die "$IMAGE:$TAG has no install/ templates; deploy the release that ships them first"

# Work in a staging folder first; it becomes the real one only after `compose config` passes.
STAGE=$(mktemp -d "$DIR/.migrate-XXXXXX")
trap 'rm -rf "$STAGE"' EXIT
cp -p app.env db.env "$STAGE/"
docker run --rm --user 0:0 --entrypoint sh -v "$STAGE:/out" "$IMAGE:$TAG" -c \
  'cp /app/install/docker-compose.yml /app/install/compose.caddy.yml /app/install/compose.traefik.yml /app/install/compose.none.yml /app/install/Caddyfile /out/'

{
  echo "# Written by deploy/migrate-to-install-layout.sh on $(date -u +%Y-%m-%dT%H:%M:%SZ)."
  echo "# Same format as \`biramail setup\` writes; the previous .env is in pre-install-layout-*/."
  echo
  # Absolute paths, so the backup and watchdog scripts (docker compose --project-directory)
  # find the files from any working directory.
  echo "COMPOSE_FILE=$DIR/docker-compose.yml:$DIR/compose.traefik.yml"
  echo "BIRAMAIL_PROXY=traefik"
  echo "BIRAMAIL_IMAGE=$IMAGE"
  echo "BIRAMAIL_TAG=$TAG"
  echo
  echo "MAIL_DOMAIN=$MAIL_DOMAIN"
  echo "MAIL_HOST=$MAIL_HOST"
  echo "API_HOST=$API_HOST"
  echo
  echo "TRAEFIK_NETWORK=proxy"
  echo "TRAEFIK_ENTRYPOINT=$ENTRYPOINT"
  echo "TRAEFIK_CERTRESOLVER=letsencrypt"
  echo "TRAEFIK_ACME_DIR=$ACME_DIR"
  echo "TRAEFIK_DISCOVERY_RULE=$DISCOVERY"
  echo
  echo "# Existing volumes are named biramail-<name>; keep this."
  echo "VOLUME_PREFIX=biramail-"
  echo "ENABLE_IPV6=$IPV6"
  echo "SPAMHAUS_DQS_KEY=$(get SPAMHAUS_DQS_KEY .env)"
  grep -E '^PUBLISH_(SMTP|SUBMISSION|SUBMISSIONS|IMAP|IMAPS|POP3S)=' .env || true
} > "$STAGE/.env"
chmod 600 "$STAGE/.env"

stage_compose() { (cd "$STAGE" && COMPOSE_FILE="$STAGE/docker-compose.yml:$STAGE/compose.traefik.yml" docker compose "$@"); }
stage_compose config -q || die "the new compose config does not validate"

if [ -n "$CHECK" ]; then
  say "check only; the new app service would be:"
  (stage_compose config app certs | grep -vE 'ADMIN_TOKEN|PASSWORD|SECRET|DATABASE_URL|_KEY|TOKEN')
  say "old keys not carried over (unused by the install layout):"
  sed -n 's/^\([A-Z0-9_]*\)=.*/\1/p' .env | grep -vxE 'BIRAMAIL_HOST|MAIL_HTTP_HOST|BIRAMAIL_TAG|BIRAMAIL_IMAGE|TRAEFIK_ENTRYPOINT|TRAEFIK_ACME_DIR|DISCOVERY_RULE|SPAMHAUS_DQS_KEY|PUBLISH_(SMTP|SUBMISSION|SUBMISSIONS|IMAP|IMAPS|POP3S)' >&2 || true
  exit 0
fi

BACKUP="$DIR/pre-install-layout-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -m 700 "$BACKUP"
cp -p .env docker-compose.yml "$BACKUP/"
say "old files saved in $BACKUP"

cp -p "$STAGE/docker-compose.yml" "$STAGE/compose.caddy.yml" "$STAGE/compose.traefik.yml" \
  "$STAGE/compose.none.yml" "$STAGE/Caddyfile" "$STAGE/.env" "$DIR/"

say "recreating containers in the install layout"
if docker compose up -d --wait --wait-timeout 180 --remove-orphans; then
  say "done. Next: install the new deploy.sh (deploy/remote-deploy.sh)."
  exit 0
fi

say "start failed; putting the old layout back"
docker compose logs --tail 60 app >&2 || true
cp -p "$BACKUP/.env" "$BACKUP/docker-compose.yml" "$DIR/"
docker compose up -d --wait --wait-timeout 180 --remove-orphans || say "ROLLBACK FAILED, check: docker compose ps"
exit 1
