#!/usr/bin/env bash
# Checks the evidence of the demo with standard tools only: no code of this project is used.
#
#   1. The certificates of Copernicus come from the public web authorities pinned in the contract.
#   2. Copernicus signed the receipts of the demo, photos and radar, letter for letter.
#   3. The receipt of 22 August 2026 contains the BLAKE3 hashes of the three original files.
#
# Needs openssl, and b3sum (https://github.com/BLAKE3-team/BLAKE3) or uv for the last part.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failed=0
check() { # check "what" command...
  local what=$1; shift
  if "$@" > "$work/log" 2>&1; then echo "  ok      $what"; else echo "  FAILED  $what"; sed 's/^/          /' "$work/log"; failed=1; fi
}
refuse() { # refuse "what" command...
  local what=$1; shift
  if "$@" > /dev/null 2>&1; then echo "  FAILED  $what"; failed=1; else echo "  ok      $what"; fi
}

echo "Authorities pinned in the contract"
for name in geotrust geotrust-g5 isrg-root-yr; do
  openssl x509 -inform DER -in "crates/core/src/$name.der" -out "$work/$name.pem"
  openssl x509 -in "$work/$name.pem" -noout -subject | sed 's/^/  /'
  if openssl verify "$work/$name.pem" > /dev/null 2>&1; then
    echo "  ok      this computer trusts it"
  else
    echo "  --      this computer does not know it: compare it with the one its owner publishes"
    openssl x509 -in "$work/$name.pem" -noout -fingerprint -sha256 | sed 's/^/          /'
  fi
done

echo "Certificates"
openssl x509 -inform DER -in data/certificates/lets-encrypt-yr1.der -out "$work/between.pem"
# The openssl of macOS has no -partial_chain: it goes up to the root authority of the computer.
if openssl verify -help 2>&1 | grep -q partial_chain; then
  geotrust=(-partial_chain -trusted "$work/geotrust.pem")
  g5=(-partial_chain -trusted "$work/geotrust-g5.pem")
else
  geotrust=(-untrusted "$work/geotrust.pem")
  g5=(-untrusted "$work/geotrust-g5.pem")
fi
for der in data/certificates/*-20*.der; do
  name=$(basename "$der" .der)
  openssl x509 -inform DER -in "$der" -out "$work/$name.pem"
  # Some certificates have expired since they signed. Check each one on the day after it started.
  start=$(echo "$name" | grep -oE '[0-9-]{10}$')
  day=$(date -u -d "$start + 1 day" +%s 2>/dev/null || date -u -j -v+1d -f %Y-%m-%d "$start" +%s)
  case $name in
    lets-encrypt-*) chain=(-CAfile "$work/isrg-root-yr.pem" -untrusted "$work/between.pem") ;;
    copernicus-2026-12-23) chain=("${g5[@]}") ;;
    *) chain=("${geotrust[@]}") ;;
  esac
  check "$name was issued by an authority of the contract" \
    openssl verify -attime "$day" "${chain[@]}" "$work/$name.pem"
  check "$name belongs to trace.dataspace.copernicus.eu" sh -c \
    "openssl x509 -in '$work/$name.pem' -noout -text | grep -q 'DNS:trace.dataspace.copernicus.eu'"
  openssl x509 -in "$work/$name.pem" -noout -pubkey > "$work/$name.pub"
done

echo "Receipts"
for folder in data/images/*/ data/radar/*/; do
  day=$(basename "$folder")
  kind=$(basename "$(dirname "$folder")")
  name=$(grep -A3 "\"day\": \"$day\"" "data/$kind/index.json" | sed -n 's/.*"certificate": "\(.*\)\.der".*/\1/p')
  check "receipt of $kind/$day, $name" \
    openssl dgst -sha256 -verify "$work/$name.pub" -signature "$folder/receipt.sig" "$folder/receipt.txt"
done
sed 's/B8A/B8B/' data/images/20260822/receipt.txt > "$work/modified.txt"
refuse "a receipt with one changed letter is refused" \
  openssl dgst -sha256 -verify "$work/copernicus-2025-12-19.pub" \
  -signature data/images/20260822/receipt.sig "$work/modified.txt"

echo "Original files of 22 August 2026"
if command -v b3sum > /dev/null; then
  hash() { b3sum --no-names "$1"; }
elif command -v uv > /dev/null; then
  hash() { uv run -q --with blake3 python -c 'import blake3, sys; print(blake3.blake3(open(sys.argv[1], "rb").read()).hexdigest())' "$1"; }
else
  echo "  --      install b3sum or uv to check the files"
  exit $failed
fi
for file in data/originals/20260822/*.jp2; do
  # In the receipt, the hash of a file comes just before its name.
  check "$(basename "$file") is the file in the receipt" \
    grep -qE "\"hash\":\"$(hash "$file")\",[^{}]*_$(basename "$file")\"" data/images/20260822/receipt.txt
done

[ $failed = 0 ] && echo "Everything is consistent."
exit $failed
