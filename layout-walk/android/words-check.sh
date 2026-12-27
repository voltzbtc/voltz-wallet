#!/bin/sh
# Counts what a dump of the metrics page holds, for one build of the app.
#
#   sh layout-walk/android/words-check.sh <name> <apk>
adb uninstall app.usevoltz > /dev/null 2>&1
adb install -r "$2" | tail -1
adb shell am start -W -n app.usevoltz/.MainActivity -d walk://metrics > /dev/null
sleep 15
adb shell 'rm -f /data/local/tmp/check.xml; uiautomator dump /data/local/tmp/check.xml' > /dev/null
adb exec-out cat /data/local/tmp/check.xml | tr '>' '\n' > /tmp/check.txt
echo "WORDS-CHECK $1: $(grep -c '<node' /tmp/check.txt) nodes, $(grep -c 'text="[^"]' /tmp/check.txt) with words, $(grep -c 'WALK-METRICS' /tmp/check.txt) with the metrics"
