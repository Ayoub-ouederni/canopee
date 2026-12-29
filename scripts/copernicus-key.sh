#!/bin/sh
# Keeps a free Copernicus S3 key in the keychain of macOS, then tries it. Nothing is shown on the
# screen, and nothing is written in this folder. Elsewhere than on macOS, set CDSE_ACCESS_KEY and
# CDSE_SECRET_KEY instead.
#
#   scripts/copernicus-key.sh          asks for the two parts of the key, keeps them, tries them
#   scripts/copernicus-key.sh --try    only tries the key that is already there
set -eu
SERVICE=canopee-copernicus

keep() { # name, value: through standard input, so that no other program sees the value
  printf 'add-generic-password -U -s %s -a %s -w "%s"\n' "$SERVICE" "$1" "$2" | security -i
}
kept() { security find-generic-password -s "$SERVICE" -a "$1" -w 2>/dev/null; }
ask() {
  printf '%s: ' "$1" >&2
  read -r value
  printf '\n' >&2
  case $value in
    '' | *[!A-Za-z0-9+/=_-]*) echo "This does not look like a key: nothing was kept." >&2; exit 1 ;;
  esac
}

if [ "${1:-}" != --try ]; then
  trap 'stty echo' EXIT INT TERM
  stty -echo
  ask 'Paste the ACCESS key (it stays invisible), then Enter'
  access=$value
  ask 'Paste the SECRET key (it stays invisible), then Enter'
  secret=$value
  stty echo
  keep access "$access"
  keep secret "$secret"
fi

access=$(kept access) && secret=$(kept secret) || { echo "No key in the keychain." >&2; exit 1; }
address='https://eodata.dataspace.copernicus.eu/eodata?list-type=2&max-keys=1&prefix=Sentinel-1/'
code=$(printf 'user = "%s:%s"\n' "$access" "$secret" |
  curl -sS -K - --aws-sigv4 aws:amz:default:s3 -o /dev/null -w '%{http_code}' "$address")
if [ "$code" = 200 ]; then
  echo "The key works."
else
  echo "Copernicus refused the key (answer $code). Make a new one and start again." >&2
  exit 1
fi
