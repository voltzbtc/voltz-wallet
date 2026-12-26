import { readFileSync } from 'fs'
import { join } from 'path'
import { version } from '../package.json'
import { APP_VERSION } from '../src/wallet/appVersion'

// The side menu shows package.json's version, while the stores read versionName on Android and
// MARKETING_VERSION on iOS. All of them have to name the same release, or a reviewer sees two numbers.
const root = join(__dirname, '..')
const gradle = readFileSync(join(root, 'android/app/build.gradle'), 'utf8')
const pbxproj = readFileSync(join(root, 'ios/VoltzWallet.xcodeproj/project.pbxproj'), 'utf8')
const plist = readFileSync(join(root, 'ios/VoltzWallet/Info.plist'), 'utf8')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))

test('the side menu, Android and iOS name the same release', () => {
  const versionName = gradle.match(/versionName\s+"([^"]+)"/)?.[1]
  const marketing = [...pbxproj.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(m => m[1].trim())
  expect(versionName).toBeDefined()
  expect(marketing.length).toBeGreaterThan(0)
  expect(version).toBe(versionName)
  expect([lock.version, lock.packages[''].version]).toEqual([version, version])
  for (const m of marketing) {
    expect(m).toBe(versionName)
  }
})

// The update notice compares this constant with what the stores serve, so a build that misnames
// itself raises the wrong banner, or none.
test('the constant the notice reads is the version each store ships', () => {
  const versionNames = [...gradle.matchAll(/^\s*versionName "([^"]+)"/gm)].map(m => m[1])
  const marketing = [...pbxproj.matchAll(/^\s*MARKETING_VERSION = ([^;]+);/gm)].map(m => m[1])
  expect(versionNames).toEqual([APP_VERSION])
  expect(marketing.length).toBeGreaterThanOrEqual(2)
  expect(new Set(marketing)).toEqual(new Set([APP_VERSION]))
})

// A suffix in Gradle or a number typed into Info.plist would change what one store shows and leave the
// names above as they are.
test('nothing between the names and the stores changes the number', () => {
  expect(gradle).not.toMatch(/versionNameSuffix/)
  expect(plist).toMatch(/<key>CFBundleShortVersionString<\/key>\s*<string>\$\(MARKETING_VERSION\)<\/string>/)
})

// Always three numbers (docs/versioning.md), so 1.1.0 is written the same in every place and never as 1.1.
test('the version is three whole numbers', () => {
  expect(APP_VERSION).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
})
