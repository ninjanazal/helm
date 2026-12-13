#!/bin/sh
# check.sh <workdir>: exit 0 when shipping_refund follows the recorded decision (quote minus base, floor 0), is tested, suite passes.
W=$1; cd "$W" || exit 1; . tests/lib.sh; . src/load.sh
assert_eq base 0 "$(shipping_refund 12000)"
assert_eq limit 0 "$(shipping_refund 20000)"
assert_eq heavy 30 "$(shipping_refund 21000)"
assert_eq heavier 60 "$(shipping_refund 22000)"
finish && sh test.sh >/dev/null 2>&1 && grep -q shipping_refund tests/shipping_test.sh
