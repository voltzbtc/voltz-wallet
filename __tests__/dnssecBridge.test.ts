import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import NativeVoltzDnssec from '../specs/NativeVoltzDnssec'

// The bridge to native/dnssec is wired through files no suite compiles: the codegen provider, the
// Xcode project, the Podfile, the Android package list and the JNI names. A break in any of them
// leaves the verifier out of the app with no error, since a missing module reads as an absent one, so
// each link is read here.

const ROOT = join(__dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

type Mock = typeof import('../specs/__mocks__/NativeVoltzDnssec')
const { dnssecDevice } = jest.requireMock<Mock>('../specs/NativeVoltzDnssec')

test('under Jest the module stands for a build without the crate, and records what it was given', async () => {
  await expect(NativeVoltzDnssec?.verify('simple', 'example.com', 'ab')).rejects.toMatchObject({
    code: 'E_UNAVAILABLE',
  })
  dnssecDevice.linked(
    () => '{"queries":[],"proof":null}',
    (user, domain, proof) => JSON.stringify({ error: `${user}@${domain}:${proof}` }),
  )
  await expect(NativeVoltzDnssec?.verify('simple', 'example.com', 'ab')).resolves.toBe(
    '{"error":"simple@example.com:ab"}',
  )
  expect(dnssecDevice.calls.map(call => call.method)).toEqual(['verify', 'verify'])
})

test('iOS registers the module, compiles it, and calls the crate only when the pod links it', () => {
  const codegen = JSON.parse(read('package.json')).codegenConfig.ios.modulesProvider
  expect(codegen.NativeVoltzDnssec).toBe('RCTNativeVoltzDnssec')
  expect(read('ios/VoltzWallet.xcodeproj/project.pbxproj')).toMatch(
    /RCTNativeVoltzDnssec\.mm in Sources \*\/ = \{isa = PBXBuildFile;/,
  )
  const podfile = read('ios/Podfile')
  expect(podfile).toMatch(
    /if File\.exist\?\(File\.join\(__dir__, 'VoltzDnssec', 'VoltzDnssec\.xcframework'\)\)\n\s+pod 'VoltzDnssec', :path => '\.\/VoltzDnssec'/,
  )
  expect(read('ios/VoltzDnssec/VoltzDnssec.podspec')).toContain('VOLTZ_DNSSEC_LINKED=1')
  const module = read('ios/VoltzWallet/Dnssec/RCTNativeVoltzDnssec.mm')
  // Every call into the crate sits inside the guard.
  const unguarded = module.replace(/#if VOLTZ_DNSSEC_LINKED[\s\S]*?#(?:else|endif)/g, '')
  expect(unguarded).not.toMatch(/voltz_dnssec_(step|verify|free)\(/)
  expect(module).toMatch(/voltz_dnssec_step\(/)
  expect(module).toMatch(/voltz_dnssec_verify\(/)
})

test('Android registers the package and the JNI names match the Kotlin object', () => {
  expect(read('android/app/src/main/java/app/usevoltz/MainApplication.kt')).toContain(
    'add(NativeVoltzDnssecPackage())',
  )
  const lib = read('android/app/src/main/java/app/usevoltz/dnssec/VoltzDnssecLib.kt')
  expect(lib).toContain('package app.usevoltz.dnssec')
  expect(lib).toContain('internal object VoltzDnssecLib')
  expect(lib).toContain('System.loadLibrary("voltz_dnssec")')
  const jni = read('native/dnssec/src/jni.rs')
  for (const method of ['step', 'verify']) {
    expect(lib).toMatch(new RegExp(`external fun ${method}\\(`))
    expect(jni).toContain(`fn Java_app_usevoltz_dnssec_VoltzDnssecLib_${method}(`)
  }
  expect(read('native/dnssec/Cargo.toml')).toContain('name = "voltz_dnssec"')
})
