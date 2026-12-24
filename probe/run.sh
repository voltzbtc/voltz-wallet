#!/bin/bash
# run.sh <name> <class> <priority> <iterations> [case]: the three update cases, or the one named, each
# iteration in a new process.
set -uo pipefail
NAME=$1; CLASS=$2; PRIO=$3; N=$4
CASES=(testAskToBuyPendsAndTheApprovalArrivesThroughUpdates testAskToBuyDeclinedLeavesNothingOpen testAnInterruptedPurchaseArrivesThroughUpdatesOnceResolved testAPurchaseNoUpdateReportedIsStillOpen)
[ -n "${5:-}" ] && CASES=("$5")
OUT=$RUNNER_TEMP/out; mkdir -p "$OUT"
FROM=$(date '+%Y-%m-%d %H:%M:%S')
TEST_RUNNER_CORE_PRIORITY=$PRIO TEST_RUNNER_LISTEN=1 xcodebuild test-without-building \
  -project probe/store-updates/Mini.xcodeproj -scheme Mini -destination "id=$UDID" -derivedDataPath "$RUNNER_TEMP/dd" \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 60 -maximum-test-execution-time-allowance 60 \
  -test-iterations "$N" -test-repetition-relaunch-enabled YES \
  "${CASES[@]/#/-only-testing:MiniTests/$CLASS/}" \
  ARCHS=arm64 ONLY_ACTIVE_ARCH=YES > "$OUT/$NAME.log" 2>&1
CODE=$?
P=$(grep -cE "^Test Case .* passed \(" "$OUT/$NAME.log"); F=$(grep -cE "^Test Case .* failed \(" "$OUT/$NAME.log")
R=$(grep -c "RECORD .* relayed, purchase 1$" "$OUT/$NAME.log"); L=$(grep -cE "RECORD .* relayed, purchase ([2-9]|1[0-9])$" "$OUT/$NAME.log")
echo "| $NAME | $CLASS | $PRIO | $P | $F | $R | $L | exit $CODE |" | tee -a "$OUT/table.md" >> "$GITHUB_STEP_SUMMARY"
grep -E "^Test Case .* (passed|failed) \(|relayed, purchase|error:" "$OUT/$NAME.log" | sed -E "s/MiniTests\.//" | cut -c1-200
xcrun simctl spawn "$UDID" log show --start "$FROM" --info --debug --style compact \
  --predicate '(process == "Mini" AND subsystem CONTAINS[c] "storekit") OR (process == "storekitd" AND (eventMessage CONTAINS "kind: updates" OR eventMessage CONTAINS "transaction store updates" OR eventMessage CONTAINS "Query returned" OR eventMessage CONTAINS "Posting transactionsupdated" OR eventMessage CONTAINS "Created transaction" OR eventMessage CONTAINS "Completing ask" OR eventMessage CONTAINS "deleteAllTransactions(for"))' \
  > "$OUT/$NAME.storekit.log" 2>/dev/null
exit 0
