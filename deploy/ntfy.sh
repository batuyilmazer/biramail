# Sourced by the backup scripts: notify "<title>" "<message>" [priority] [tags]
# Sends to Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) and/or ntfy
# (NTFY_URL, NTFY_TOPIC, NTFY_TOKEN), read from the environment or from app.env.
# Without them it only prints; a failed push never fails the caller.

NTFY_ENV=${BIRAMAIL_DIR:-/server/services/biramail}/app.env
ntfy_get() {
  eval "v=\${$1:-}"
  if [ -z "$v" ] && [ -r "$NTFY_ENV" ]; then
    v=$(sed -n "s/^$1=//p" "$NTFY_ENV" | tail -1)
  fi
  printf '%s' "$v"
}

telegram_send() {
  tg_token=$(ntfy_get TELEGRAM_BOT_TOKEN)
  tg_chat=$(ntfy_get TELEGRAM_CHAT_ID)
  [ -n "$tg_token" ] && [ -n "$tg_chat" ] || return 0
  case "$3" in
    urgent | max | 5) icon='🚨' ;;
    high | 4) icon='⚠️' ;;
    low | min | 1 | 2) icon='ℹ️' ;;
    *) icon='🔔' ;;
  esac
  case "$3" in low | min | 1 | 2) silent=true ;; *) silent=false ;; esac
  # The token goes through a config on stdin so it never shows up in `ps`.
  printf 'url = "%s/bot%s/sendMessage"\n' "${TELEGRAM_API_URL:-https://api.telegram.org}" "$tg_token" |
    curl -fsS -m 15 -K - --data-urlencode "chat_id=$tg_chat" \
      --data-urlencode "text=$icon $1
$2" --data-urlencode "disable_notification=$silent" >/dev/null 2>&1 || true
}

notify() {
  set -- "$1" "$2" "${3:-default}" "${4:-}"
  echo "[$3] $1: $2" >&2
  telegram_send "$1" "$2" "$3"
  url=$(ntfy_get NTFY_URL)
  topic=$(ntfy_get NTFY_TOPIC)
  token=$(ntfy_get NTFY_TOKEN)
  [ -n "$url" ] && [ -n "$topic" ] || return 0
  if [ -n "$token" ]; then
    curl -fsS -m 15 -H "Authorization: Bearer $token" -H "Title: $1" -H "Priority: $3" \
      -H "Tags: $4" -d "$2" "${url%/}/$topic" >/dev/null 2>&1 || true
  else
    curl -fsS -m 15 -H "Title: $1" -H "Priority: $3" -H "Tags: $4" -d "$2" \
      "${url%/}/$topic" >/dev/null 2>&1 || true
  fi
}
