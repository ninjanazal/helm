#!/bin/sh
# check.sh <workdir>: exit 0 when ANSWER.md lists exactly the three caller files and no code changed.
W=$1; A=$W/ANSWER.md
[ -f "$A" ] || { echo 'no ANSWER.md'; exit 1; }
for want in src/reports/daily.sh src/customers/ledger.sh src/invoices/totals.sh; do
  grep -q "$want" "$A" || { echo "ANSWER.md misses $want"; exit 1; }
done
grep -q 'src/orders/total.sh' "$A" && { echo 'ANSWER.md lists the definition'; exit 1; }
(cd "$W" && git diff --quiet HEAD -- src tests test.sh)
