import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// iOS can say that a screen is recorded or mirrored, never stop it, so a phrase screen hides its words
// only while some signal says captured. Two sources can: the screen's isCaptured and, from iOS 17, each
// window scene's sceneCaptureState, and UIKit documents no order between them. The rule is captured
// while any source says so. It lives in Objective-C that Jest cannot run, so it is read here, as
// sceneLifecycle.test.ts reads the scene life cycle; ios/VoltzWalletTests/VoltzCaptureWatchTests.swift
// drives the watch itself. Each check also finds something it must find, so a pattern that drifts
// fails instead of passing on an empty match.

const ROOT = join(__dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
// Comments name what the code must not do, so only code is searched.
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const WATCH = 'ios/VoltzWallet/Capture/VoltzCaptureWatch.m'
const WATCH_HEADER = 'ios/VoltzWallet/Capture/VoltzCaptureWatch.h'
const MODULE = 'ios/VoltzWallet/Capture/RCTNativeVoltzCapture.mm'
const XCTEST = 'ios/VoltzWalletTests/VoltzCaptureWatchTests.swift'
const PBXPROJ = 'ios/VoltzWallet.xcodeproj/project.pbxproj'
// The app target's Sources phase and the test target's, by their ids.
const APP_SOURCES_PHASE = '13B07F871A680F5B00A75B9A /* Sources */ = {'
const TEST_SOURCES_PHASE = 'DF6EEC3A4C3E3DFBE2B658E8 /* Sources */ = {'
const IOS17 = 'if (@available(iOS 17.0, *))'

// The body of the first block opened at or after `at`, by counting braces. None of the files read here
// holds a brace inside a string.
function blockAt(source: string, at: number): string {
  expect(at).toBeGreaterThan(-1)
  const open = source.indexOf('{', at)
  expect(open).toBeGreaterThan(-1)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') {
      depth++
    } else if (source[i] === '}') {
      depth--
      if (depth === 0) {
        return source.slice(open + 1, i)
      }
    }
  }
  throw new Error('unbalanced braces')
}

const body = (source: string, signature: RegExp) => blockAt(source, source.search(signature))
const count = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].length

const IS_CAPTURED = /\.isCaptured\b/g
const SCENE_STATE = /\bsceneCaptureState\b/g

const watch = () => code(read(WATCH))
const captured = () => body(watch(), /static BOOL VoltzCaptured\(UIScreen \*_Nullable changed\)/)
// The block an observer of `name` runs.
function observerBlock(source: string, name: string): string {
  const at = source.indexOf(`addObserverForName:${name}`)
  expect(at).toBeGreaterThan(-1)
  return blockAt(source, source.indexOf('usingBlock:', at))
}

function swiftAndObjcUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap(name => {
    const path = join(dir, name)
    if (statSync(join(ROOT, path)).isDirectory()) {
      return swiftAndObjcUnder(path)
    }
    return /\.(swift|m|mm|h)$/.test(name) ? [path] : []
  })
}

function phaseFiles(project: string, phase: string): string {
  const at = project.indexOf(phase)
  expect(at).toBeGreaterThan(-1)
  const rest = project.slice(at)
  return rest.slice(0, rest.indexOf(');'))
}

describe('the read answers captured while any source says so (I6)', () => {
  test('every read of either source is inside VoltzCaptured, in the watch and in the whole app', () => {
    const whole = watch()
    const inside = captured()
    expect(count(inside, IS_CAPTURED)).toBe(2)
    expect(count(whole, IS_CAPTURED)).toBe(count(inside, IS_CAPTURED))
    expect(count(inside, SCENE_STATE)).toBe(1)
    expect(count(whole, SCENE_STATE)).toBe(count(inside, SCENE_STATE))

    const readers = swiftAndObjcUnder('ios/VoltzWallet').filter(path => {
      const source = code(read(path))
      return count(source, IS_CAPTURED) + count(source, SCENE_STATE) > 0 || source.includes('mainScreen')
    })
    expect(readers).toEqual([WATCH])
    expect(whole).not.toContain('mainScreen')
  })

  test('each source that says captured answers captured, and only no scene at all ends the loop otherwise', () => {
    const inside = captured()
    expect(inside).toMatch(/if \(changed\.isCaptured\) \{\s*return YES;\s*\}/)
    expect(inside).toMatch(/for \(UIScene \*scene in UIApplication\.sharedApplication\.connectedScenes\)/)
    expect(inside).toMatch(/if \(windowScene\.screen\.isCaptured\) \{\s*return YES;\s*\}/)
    expect(inside).toMatch(
      /if \(windowScene\.traitCollection\.sceneCaptureState == UISceneCaptureStateActive\) \{\s*return YES;\s*\}/,
    )
    // A NO from one source never decides; the only other answer is the one after every scene said no,
    // and with no window scene to ask it is captured.
    expect(inside).not.toMatch(/return NO\b/)
    expect(inside).not.toMatch(/\bbreak\b/)
    expect([...inside.matchAll(/return ([^;]+);/g)].map(match => match[1]).sort()).toEqual([
      '!asked',
      'YES',
      'YES',
      'YES',
    ])
    expect(inside).toMatch(/asked = YES;\s*if \(windowScene\.screen\.isCaptured\)/)
  })

  test('the scene trait is read only from iOS 17, the release that has it', () => {
    const inside = captured()
    const guarded = blockAt(inside, inside.indexOf(IOS17))
    expect(count(guarded, SCENE_STATE)).toBe(1)
    expect(count(inside.replace(guarded, ''), SCENE_STATE)).toBe(0)
  })
})

describe('both triggers answer with that read (I6)', () => {
  test('the screen notification answers for the screen it names', () => {
    const block = observerBlock(watch(), 'UIScreenCapturedDidChangeNotification')
    const named = /UIScreen \*(\w+) = [^;]*\bnote\.object\b[^;]*;/.exec(block)
    expect(named).not.toBeNull()
    expect(block).toContain(`[weakSelf send:VoltzCaptured(${named?.[1]})]`)
  })

  test('from iOS 17 every window scene, one connected later too, answers its trait change', () => {
    const source = watch()
    const register = body(source, /- \(void\)watchScene:\(id\)scene/)
    expect(register).toContain(IOS17)
    const guarded = blockAt(register, register.indexOf(IOS17))
    expect(guarded).toContain('registerForTraitChanges:@[UITraitSceneCaptureState.class]')
    expect(blockAt(guarded, guarded.indexOf('withHandler:'))).toContain('[weakSelf send:VoltzCaptured(nil)]')
    expect(count(source, /\bregisterForTraitChanges:/g)).toBe(1)

    const begin = body(source, /- \(void\)beginWithChange:/)
    const later = blockAt(begin, begin.indexOf(IOS17))
    expect(later).toMatch(/for \(UIScene \*scene in UIApplication\.sharedApplication\.connectedScenes\) \{\s*\[self watchScene:scene\];/)
    expect(later).toContain('addObserverForName:UISceneWillConnectNotification')
    expect(observerBlock(later, 'UISceneWillConnectNotification')).toContain('[weakSelf watchScene:note.object]')
  })

  test('a stop removes both observers and every registration still alive, and silences what UIKit queued', () => {
    const source = watch()
    expect(body(source, /- \(void\)stop\b/)).toContain('[self end]')
    const end = body(source, /- \(void\)end\b/)
    expect(end).toContain('_change = nil;')
    expect(end).toContain('[center removeObserver:_screenObserver]')
    expect(end).toContain('[center removeObserver:_sceneObserver]')
    expect(end).toContain('unregisterForTraitChanges:')
    expect(body(source, /- \(void\)send:\(BOOL\)captured/)).toMatch(/if \(_change != nil\) \{\s*_change\(captured\);/)
  })
})

describe('the TurboModule relays the watch and reads nothing itself (I6)', () => {
  const module = () => code(read(MODULE))

  test('it neither reads a source nor observes the screen', () => {
    const source = module()
    expect(source).toContain('#import "VoltzCaptureWatch.h"')
    expect(count(source, IS_CAPTURED)).toBe(0)
    expect(count(source, SCENE_STATE)).toBe(0)
    expect(source).not.toContain('UIScreenCapturedDidChangeNotification')
    expect(source).not.toContain('mainScreen')
  })

  test('the watch starts once the emitter is set and stops on invalidate', () => {
    const source = module()
    const setter = body(source, /- \(void\)setEventEmitterCallback:/)
    const superAt = setter.indexOf('[super setEventEmitterCallback:')
    expect(superAt).toBeGreaterThan(-1)
    expect(setter.indexOf('[_watch startWithChange:')).toBeGreaterThan(superAt)
    expect(blockAt(setter, setter.indexOf('startWithChange:'))).toContain('[weakSelf emitOnCapturedChange:captured]')
    expect(body(source, /- \(void\)invalidate\b/)).toContain('[_watch stop]')
  })

  test('the promise resolves on the main queue with the same read the events send', () => {
    const promise = body(module(), /- \(void\)isCaptured:\(RCTPromiseResolveBlock\)resolve/)
    const onMain = blockAt(promise, promise.indexOf('dispatch_async(dispatch_get_main_queue()'))
    expect(onMain).toMatch(/^\s*resolve\(VoltzCaptureWatch\.capturedNow\);\s*$/)
  })
})

describe('the watch is compiled into the app and reached by XCTest under its own name (I6)', () => {
  test('VoltzCaptureWatch.m is in the app target, never in the test target', () => {
    const project = read(PBXPROJ)
    const buildFile = /(\w{24}) \/\* VoltzCaptureWatch\.m in Sources \*\/ = \{isa = PBXBuildFile; fileRef = (\w{24}) /.exec(project)
    expect(buildFile).not.toBeNull()
    const [, buildFileId, fileRefId] = buildFile as RegExpExecArray
    const app = phaseFiles(project, APP_SOURCES_PHASE)
    expect(app).toContain('RCTNativeVoltzCapture.mm in Sources')
    expect(app).toContain(`${buildFileId} /* VoltzCaptureWatch.m in Sources */`)
    // A second copy of the class in the test bundle would clash with the app's at load.
    expect(phaseFiles(project, TEST_SOURCES_PHASE)).not.toContain('VoltzCaptureWatch.m')

    const fileRef = new RegExp(`${fileRefId} /\\* VoltzCaptureWatch\\.m \\*/ = \\{isa = PBXFileReference;[^}]*path = ([^;]+);`).exec(
      project,
    )
    expect(fileRef?.[1]).toBe('VoltzCaptureWatch.m')
    const group = /C0A7F1D2E3B4C5D6E7F8A904 \/\* Capture \*\/ = \{[\s\S]*?\};/.exec(project)?.[0]
    expect(group).toContain(`${fileRefId} /* VoltzCaptureWatch.m */`)
    expect(group).toContain('path = VoltzWallet/Capture;')
    expect(existsSync(join(ROOT, 'ios/VoltzWallet/Capture', fileRef?.[1] ?? ''))).toBe(true)

    const testFile = /(\w{24}) \/\* VoltzCaptureWatchTests\.swift in Sources \*\/ = \{isa = PBXBuildFile;/.exec(project)
    expect(phaseFiles(project, TEST_SOURCES_PHASE)).toContain(`${testFile?.[1]} /* VoltzCaptureWatchTests.swift in Sources */`)
  })

  test('the class and selectors XCTest asks for by name are the ones the header declares', () => {
    const header = code(read(WATCH_HEADER))
    const test = read(XCTEST)
    const name = /@interface (\w+) : NSObject/.exec(header)?.[1]
    expect(name).toBe('VoltzCaptureWatch')
    expect(test).toContain(`NSClassFromString("${name}")`)
    expect(code(read(WATCH))).toContain(`@implementation ${name}`)
    expect(header).toMatch(/- \(void\)startWithChange:\(void \(\^\)\(BOOL captured\)\)change;/)
    expect(header).toMatch(/- \(void\)stop;/)
    expect(header).toMatch(/\+ \(NSNumber \*\)capturedNow;/)
    for (const selector of ['startWithChange:', 'stop', 'capturedNow']) {
      expect(test).toContain(`NSSelectorFromString("${selector}")`)
    }
  })
})
