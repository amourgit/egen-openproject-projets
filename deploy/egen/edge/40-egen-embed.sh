#!/bin/sh
# Lets the EGEN Core embed OpenProject in an iframe. Runs at container start (nginx image: /docker-entrypoint.d).
#
#   EGEN_FRAME_ANCESTORS     Shell origin(s) allowed to frame the app (space or comma separated). https, or http on
#                            localhost or on the plain-http domains below. Unset: nothing changes and OpenProject
#                            refuses to be framed, as before.
#   EGEN_PUBLIC_URL          Public URL of this app (same rule): published in /egen-config.json.
#   EGEN_APP_VERSION         Version written in that declaration (default 1.0.0).
#   EGEN_PLAIN_HTTP_DOMAINS  Domains (and their subdomains) where plain http is accepted. Default: egen.com.
#
# OpenProject sends `frame-ancestors 'self'` in its nonce-based Content-Security-Policy and X-Frame-Options: SAMEORIGIN.
# The edge drops the legacy header and inserts the allowed origins right after 'self' in OpenProject's own policy,
# whatever else that policy says. Paths are overridable so the script can be tested outside a container.
set -eu

OUT_DIR="${EGEN_OUT_DIR:-/usr/share/nginx/egen}"
CONF_DIR="${EGEN_NGINX_EGEN_DIR:-/etc/nginx/egen}"
SNIPPET="${EGEN_EMBED_SNIPPET:-/etc/nginx/snippets/egen-embed.conf}"
TEMPLATE="${EGEN_CONFIG_TEMPLATE:-/usr/share/egen/egen-config.json.template}"

log() { echo "egen-embed: $*"; }

# An origin and nothing else: scheme, host, optional port; no credentials, no path. https always; http only on
# localhost and on the plain-http domains (the domain itself or any subdomain of it).
is_origin() {
  printf '%s' "$1" | grep -Eq '^https?://(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]+)?$' || return 1
  case "$1" in
    https://*) return 0 ;;
  esac
  host="${1#http://}"
  case "$host" in
    \[*) host="${host%%]*}]" ;;
    *) host="${host%%:*}" ;;
  esac
  case "$host" in
    localhost|127.0.0.1|'[::1]') return 0 ;;
  esac
  for domain in $(printf '%s' "${EGEN_PLAIN_HTTP_DOMAINS:-egen.com}" | tr ',' ' '); do
    case "$host" in
      "$domain"|*."$domain") return 0 ;;
    esac
  done
  return 1
}

mkdir -p "$OUT_DIR" "$CONF_DIR" "$(dirname "$SNIPPET")"
# Start from "off": a restart with other settings must not keep what a previous start wrote.
rm -f "$OUT_DIR/egen-host-origins.json" "$OUT_DIR/egen-config.json" "$CONF_DIR"/*.conf
printf '# embedding off\n' > "$SNIPPET"

origins=""
json_origins=""
for item in $(printf '%s' "${EGEN_FRAME_ANCESTORS:-}" | tr ',' ' '); do
  if is_origin "$item"; then
    origins="${origins:+$origins }$item"
    json_origins="${json_origins:+$json_origins,}\"$item\""
  else
    log "ignoring invalid origin in EGEN_FRAME_ANCESTORS: $item"
  fi
done

if [ -z "$origins" ]; then
  [ -z "${EGEN_FRAME_ANCESTORS:-}" ] || log "EGEN_FRAME_ANCESTORS has no valid origin: OpenProject stays unframable"
  exit 0
fi

# $egen_csp is OpenProject's policy with the origins added after 'self' (empty when it sent none: nginx then
# sends no header). Origins were validated above, so they cannot break out of the string.
{
  printf 'map $upstream_http_content_security_policy $egen_csp {\n'
  printf '    "~^(?<csp_before>.*)frame-ancestors '"'"'self'"'"'(?<csp_after>.*)$" "${csp_before}frame-ancestors '"'"'self'"'"' %s${csp_after}";\n' "$origins"
  printf '    default $upstream_http_content_security_policy;\n'
  printf '}\n'
} > "$CONF_DIR/00-egen-csp.conf"
{
  printf 'proxy_hide_header X-Frame-Options;\n'
  printf 'proxy_hide_header Content-Security-Policy;\n'
  printf 'add_header Content-Security-Policy $egen_csp always;\n'
} > "$SNIPPET"
printf '{"hostOrigins":[%s]}\n' "$json_origins" > "$OUT_DIR/egen-host-origins.json"
log "framing allowed for: $origins"

if [ -n "${EGEN_PUBLIC_URL:-}" ]; then
  public_url="${EGEN_PUBLIC_URL%/}"
  if is_origin "$public_url"; then
    sed "s|@EGEN_PUBLIC_URL@|$public_url|; s|@EGEN_APP_VERSION@|${EGEN_APP_VERSION:-1.0.0}|" "$TEMPLATE" > "$OUT_DIR/egen-config.json"
    log "declaration published at $public_url/egen-config.json"
  else
    log "EGEN_PUBLIC_URL is not a valid origin: /egen-config.json not published"
  fi
else
  log "EGEN_PUBLIC_URL unset: /egen-config.json not published"
fi
