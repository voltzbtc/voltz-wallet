# Version numbers

How a release of the app gets its number. The rule is [Semantic Versioning](https://semver.org/) read for
an app. SemVer counts from a public API, which an app does not have, so what counts here is what a person
can do with the app they already have installed.

## Which number rises

A version is always three numbers, major, minor and patch, zeros included (`1.1.0`, never `1.1`).

| Number | Rises when | Examples |
|---|---|---|
| Major, `2.0.0` | The update takes something away or asks something of the person | A phone's system version is no longer supported, a feature leaves for good, funds or a wallet need a step before or after updating |
| Minor, `1.1.0` | A person can do something they could not do before | A new screen, setting, language or way to pay |
| Patch, `1.0.16` | Anything else that reaches people | Fixes, wording, looks, speed, translations, dependency and SDK updates that add nothing to use |

- The highest number that applies rises by one, and those to its right go back to zero.
- The size of the work does not count. A small new option raises the minor, and a large rewrite nobody
  notices raises the patch.
- Each number is a whole number and has no ceiling. `1.10.0` comes after `1.9.0`, and `1.9.0` does not turn into
  `2.0.0`. The update notice (`isOlderVersion` in `src/wallet/updateNotice.ts`) compares them this way.
- A change to documentation, tests or tooling alone makes no release.

## The two stores

- Android and iPhone share the number, and the same number means the same shared code. The iPhone build of
  a version may come from a later commit than the Android one only when everything added that ships is in
  the iOS project.
- A store may skip a version, for example when a review holds one while the next is already out. In each store the
  number only rises.
- A version that reached production in a store is closed there. A fix, however small, is the next number.
  A version still in testing, or refused in review, may be built again under the same number with a new
  build number.

## Build numbers

The build number tells packages apart for the stores and says nothing about what is in them. The two
stores count separately, and neither count goes back when the version rises.

- **Android**, `versionCode` in `android/app/build.gradle`, rises by one for every package sent to Google
  Play, which never takes the same one twice.
- **iPhone**, `CFBundleVersion`, rises by one for every upload to App Store Connect. It is given when the
  archive is made, so `CURRENT_PROJECT_VERSION` stays at 1 in the project.

## Making a version

One pull request, titled `build: version 1.1.0 (37)` with the version and the `versionCode`, moves the
number everywhere it is written:

- `version` in `package.json` and `package-lock.json`, which the side menu shows
- `APP_VERSION` in `src/wallet/appVersion.ts`, which the update notice compares
- `versionName` and `versionCode` in `android/app/build.gradle`
- `MARKETING_VERSION` in `ios/VoltzWallet.xcodeproj/project.pbxproj`, in both configurations

`__tests__/appVersion.test.ts` fails when one of the names differs or is not three numbers. The commit the
Android package was built from gets the signed tag `v1.1.0`, and a tag never moves.

## Versions before this rule

1.0.1 to 1.0.15 raised only the last number, new features included. They keep their numbers. The first
release after them that brings something new is 1.1.0.

## Where the rule comes from

- [Semantic Versioning 2.0.0](https://semver.org/), for the three numbers, the return to zero, comparing
  them as numbers, and never changing a released version
- [Version your app](https://developer.android.com/studio/publish/versioning), Android's
  `versionName` that people see and `versionCode` that has to rise
- [Core Foundation Keys](https://developer.apple.com/library/archive/documentation/General/Reference/InfoPlistKeyReference/Articles/CoreFoundationKeys.html),
  Apple's three whole numbers for a released version, and
  [TN2420](https://developer.apple.com/library/archive/technotes/tn2420/_index.html), a version that only
  rises and is never used again. Both are archived pages.
