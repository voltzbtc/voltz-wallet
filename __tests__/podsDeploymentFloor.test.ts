import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Xcode 27's SDK fails Pods resource-bundle targets that declare a deployment target below iOS 15, and
// no suite compiles the Pods project, so the Podfile hook that floors them is read here.

const ROOT = join(__dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

test('the app target stays at 15.1 in every configuration', () => {
  const targets = read('ios/VoltzWallet.xcodeproj/project.pbxproj').match(
    /IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;/g,
  )
  expect(targets?.length).toBeGreaterThan(0)
  expect(new Set(targets)).toEqual(new Set(['IPHONEOS_DEPLOYMENT_TARGET = 15.1;']))
})

test('post_install drops a Pods target deployment target below the floor, after React Native raises its own', () => {
  const podfile = read('ios/Podfile')
  const post = podfile.slice(podfile.indexOf('post_install do |installer|'))
  const rn = post.indexOf('react_native_post_install(')
  const hook = post.indexOf('installer.pods_project.targets.each')
  expect(rn).toBeGreaterThan(-1)
  expect(hook).toBeGreaterThan(rn)
  expect(post).toMatch(/floor = Gem::Version\.new\(min_ios_version_supported\)/)
  expect(post).toMatch(
    /declared = build_config\.build_settings\['IPHONEOS_DEPLOYMENT_TARGET'\]\n\s+if declared && Gem::Version\.new\(declared\) < floor\n\s+build_config\.build_settings\.delete\('IPHONEOS_DEPLOYMENT_TARGET'\)/,
  )
})
