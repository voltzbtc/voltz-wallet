#!/bin/sh
# From API 34 the product marks its window so that only services declared as accessibility tools read its
# text, and uiautomator is not one: its dump holds the app's views and none of their words. The walk's own
# build leaves the mark off, in the copy of the source on the build machine only. The mark decides who may
# read the text and has no part in the layout, and this build draws a stand-in wallet with no secret in it.
#
#   sh layout-walk/android/open-to-readers.sh
set -eu
file=android/app/src/main/java/app/usevoltz/MainActivity.kt
test "$(grep -c 'View.ACCESSIBILITY_DATA_SENSITIVE_YES' "$file")" = 1
sed 's/View\.ACCESSIBILITY_DATA_SENSITIVE_YES/View.ACCESSIBILITY_DATA_SENSITIVE_NO/' "$file" > "$file.walk"
mv "$file.walk" "$file"
test "$(grep -c 'View.ACCESSIBILITY_DATA_SENSITIVE_NO' "$file")" = 1
