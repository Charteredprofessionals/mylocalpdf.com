#!/bin/bash
# one suite -> append one summary line to /tmp/regression.log
s="$1"
OUT=$(timeout 300 bash "scripts/$s" 2>&1)
RC=$?
if [ $RC -eq 0 ]; then echo "OK   $s" >> /tmp/regression.log
else echo "FAIL $s (rc=$RC): $(echo "$OUT" | rg '^FAIL' | head -3 | tr '\n' '|')" >> /tmp/regression.log; fi
