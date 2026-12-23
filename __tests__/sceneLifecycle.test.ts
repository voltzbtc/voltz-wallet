import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// The iOS app runs on UIKit's scene life cycle, which the iOS 27 SDK requires to launch at all. Its
// rules live in Swift, Objective-C and plist files Jest cannot run, so they are read here, as
// storeIos.test.ts reads the store bridge. Each check also finds something it must find, so a path or
// pattern that drifts fails instead of passing on an empty match. ios/VoltzWalletTests drives the
// cover itself.

const ROOT = join(__dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
// Comments name what the code must not do, so only code is searched.
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const APP_DELEGATE = 'ios/VoltzWallet/AppDelegate.swift'
const SCENE_DELEGATE = 'ios/VoltzWallet/SceneDelegate.swift'
const COVER = 'ios/VoltzWallet/Privacy/VoltzPrivacyCover.swift'
const INFO_PLIST = 'ios/VoltzWallet/Info.plist'
const PBXPROJ = 'ios/VoltzWallet.xcodeproj/project.pbxproj'
const BRIDGING_HEADER = 'ios/VoltzWallet/VoltzWallet-Bridging-Header.h'
const RNFB_HEADER =
  'node_modules/@react-native-firebase/messaging/ios/RNFBMessaging/RNFBMessaging+UNUserNotificationCenter.h'
// The app target's Sources phase, by its id, which the test target's phase does not share.
const APP_SOURCES_PHASE = '13B07F871A680F5B00A75B9A /* Sources */ = {'

// The body of the first block opened at or after `at`, by counting braces. None of the files read here
// holds a brace inside a string.
function blockAt(source: string, at: number): { body: string; end: number } {
  const open = source.indexOf('{', at)
  expect(open).toBeGreaterThan(-1)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') {
      depth++
    } else if (source[i] === '}') {
      depth--
      if (depth === 0) {
        return { body: source.slice(open + 1, i), end: i + 1 }
      }
    }
  }
  throw new Error('unbalanced braces')
}

function body(source: string, signature: RegExp): string {
  const at = source.search(signature)
  expect(at).toBeGreaterThan(-1)
  return blockAt(source, at).body
}

const sceneDelegate = () => code(read(SCENE_DELEGATE))
const willConnect = () => body(sceneDelegate(), /func scene\(\s*_ scene: UIScene,\s*willConnectTo /)
const didFinishLaunching = () => body(code(read(APP_DELEGATE)), /didFinishLaunchingWithOptions/)
const cover = () => code(read(COVER))

// The branch for a scene that finds a React root already made, and where it ends in its caller.
function reuseBranch(): { body: string; end: number; source: string } {
  const source = willConnect()
  const at = source.indexOf('if let root = app.reactRoot')
  expect(at).toBeGreaterThan(-1)
  return { ...blockAt(source, at), source }
}

// Enough of Apple's XML property list for Info.plist: dict, array, key, string, integer, true, false.
type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue }

function parsePlist(xml: string): PlistValue {
  const tokens = [...xml.matchAll(/<(\/?)([A-Za-z]+)[^>]*?(\/?)>([^<]*)/g)]
    .map(([, closing, name, selfClosing, text]) => ({ closing: closing === '/', name, selfClosing: selfClosing === '/', text }))
    .filter(token => token.name !== 'plist')
  let i = 0
  const next = () => {
    const token = tokens[i++]
    if (!token) {
      throw new Error('the property list ends early')
    }
    return token
  }
  const close = (name: string) => {
    const token = next()
    if (!token.closing || token.name !== name) {
      throw new Error(`expected </${name}>, found <${token.name}>`)
    }
  }
  const value = (): PlistValue => {
    const token = next()
    if (token.closing) {
      throw new Error(`unexpected </${token.name}>`)
    }
    switch (token.name) {
      case 'true':
      case 'false':
        if (!token.selfClosing) {
          close(token.name)
        }
        return token.name === 'true'
      case 'string':
        close('string')
        return token.text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      case 'integer':
        close('integer')
        return Number(token.text)
      case 'array': {
        const items: PlistValue[] = []
        while (!tokens[i]?.closing) {
          items.push(value())
        }
        close('array')
        return items
      }
      case 'dict': {
        const entries: { [key: string]: PlistValue } = {}
        while (!tokens[i]?.closing) {
          const key = next()
          if (key.name !== 'key') {
            throw new Error(`expected <key>, found <${key.name}>`)
          }
          close('key')
          entries[key.text] = value()
        }
        close('dict')
        return entries
      }
      default:
        throw new Error(`unsupported <${token.name}>`)
    }
  }
  return value()
}

const asDict = (value: PlistValue | undefined) => {
  expect(value).toEqual(expect.any(Object))
  expect(Array.isArray(value)).toBe(false)
  return value as { [key: string]: PlistValue }
}

const swiftAndObjcUnder = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap(entry => {
    const path = `${dir}/${entry}`
    if (statSync(join(ROOT, path)).isDirectory()) {
      return swiftAndObjcUnder(path)
    }
    return /\.(swift|m|mm)$/.test(entry) ? [path] : []
  })

// The settings of the app target's two configurations: the test bundle has no Info.plist of its own.
function appBuildSettings(): string[] {
  return [...read(PBXPROJ).matchAll(/isa = XCBuildConfiguration;[\s\S]*?buildSettings = \{([\s\S]*?)\n\t\t\t\};/g)]
    .map(m => m[1])
    .filter(settings => settings.includes('INFOPLIST_FILE = VoltzWallet/Info.plist;'))
}

describe('scene manifest (I10)', () => {
  test('the control parser reads a nested manifest and refuses a malformed one', () => {
    const sample =
      '<plist version="1.0"><dict><key>A</key><dict><key>B</key><array><dict><key>C</key>' +
      '<string>x &amp; y</string></dict></array><key>D</key><false/></dict></dict></plist>'
    expect(parsePlist(sample)).toEqual({ A: { B: [{ C: 'x & y' }], D: false } })
    expect(() => parsePlist('<plist><dict><key>A</key></dict></plist>')).toThrow()
  })

  // UIKit launches an app built with the iOS 27 SDK only when it declares a scene. One configuration,
  // one scene at a time, and the root built in code, as React Native's template and Expo write it.
  test('Info.plist declares one window scene, delegated to SceneDelegate, with no storyboard', () => {
    const xml = read(INFO_PLIST)
    const plist = asDict(parsePlist(xml))
    expect(plist.CFBundleDisplayName).toBe('Voltz')
    const manifest = asDict(plist.UIApplicationSceneManifest)
    expect(manifest.UIApplicationSupportsMultipleScenes).toBe(false)
    const configurations = asDict(manifest.UISceneConfigurations)
    expect(Object.keys(configurations)).toEqual(['UIWindowSceneSessionRoleApplication'])
    const roles = configurations.UIWindowSceneSessionRoleApplication as PlistValue[]
    expect(roles).toHaveLength(1)
    const configuration = asDict(roles[0])
    expect(configuration.UISceneDelegateClassName).toBe('$(PRODUCT_MODULE_NAME).SceneDelegate')
    expect(configuration).not.toHaveProperty('UISceneStoryboardFile')
    expect(plist).not.toHaveProperty('UIMainStoryboardFile')
    expect(xml).not.toMatch(/UISceneStoryboardFile|UIMainStoryboardFile/)
  })

  // A UISceneDelegateClassName that does not resolve to a class in the binary leaves a black screen
  // (expo/fyi ios-scene-lifecycle.md, Troubleshooting), with no build error.
  test('SceneDelegate is a Swift class under its own name, compiled into the app target', () => {
    const source = sceneDelegate()
    expect(source).toMatch(/^class SceneDelegate\s*:\s*UIResponder\s*,\s*UIWindowSceneDelegate\s*\{/m)
    expect(source).not.toMatch(/@objc\s*\(/)

    const project = read(PBXPROJ)
    const buildFile = /(\w{24}) \/\* SceneDelegate\.swift in Sources \*\/ = \{isa = PBXBuildFile; fileRef = (\w{24}) /.exec(
      project,
    )
    expect(buildFile).not.toBeNull()
    const [, buildFileId, fileRefId] = buildFile as RegExpExecArray
    const phase = project.slice(project.indexOf(APP_SOURCES_PHASE))
    expect(project.indexOf(APP_SOURCES_PHASE)).toBeGreaterThan(-1)
    const files = phase.slice(0, phase.indexOf(');'))
    expect(files).toContain('AppDelegate.swift in Sources')
    expect(files).toContain(`${buildFileId} /* SceneDelegate.swift in Sources */`)
    const fileRef = new RegExp(`${fileRefId} /\\* SceneDelegate\\.swift \\*/ = \\{isa = PBXFileReference;[^}]*path = ([^;]+);`).exec(
      project,
    )
    expect(fileRef?.[1]).toBe('VoltzWallet/SceneDelegate.swift')
    expect(existsSync(join(ROOT, 'ios', fileRef?.[1] ?? ''))).toBe(true)
  })
})

describe('one React root per process (I3)', () => {
  // A second start would run a second JS app beside the first, with its own wallet session.
  test('React Native starts once, in SceneDelegate, only for a scene that finds no root kept', () => {
    const starts = swiftAndObjcUnder('ios/VoltzWallet').flatMap(path =>
      [...code(read(path)).matchAll(/startReactNative/g)].map(() => path),
    )
    expect(starts).toEqual([SCENE_DELEGATE])

    const { body: reuse, end, source } = reuseBranch()
    expect(reuse).toContain('window.rootViewController = root')
    expect(reuse).not.toContain('startReactNative')
    expect(reuse.trim()).toMatch(/\breturn$/)
    const start = source.indexOf('startReactNative(')
    expect(start).toBeGreaterThan(end)
    expect(source.indexOf('app.reactRoot = window.rootViewController', start)).toBeGreaterThan(start)
  })
})

describe('the lock cover under scenes (I1, I2, I9)', () => {
  // UIKit photographs the app switcher card once sceneDidEnterBackground returns, so the stamp and
  // the cover come first.
  test('a leave is stamped and covered first thing in sceneDidEnterBackground', () => {
    const leave = body(sceneDelegate(), /func sceneDidEnterBackground\(/)
    expect(leave.trim().startsWith('VoltzPrivacyCover.shared.didEnterBackground()')).toBe(true)
  })

  test('each connected scene hosts the cover, and one connected while away is covered before it shows', () => {
    const connect = willConnect()
    const install = connect.indexOf('VoltzPrivacyCover.shared.install(host: window)')
    expect(install).toBeGreaterThan(-1)
    expect(install).toBeLessThan(connect.indexOf('if let root = app.reactRoot'))
    const { body: reuse } = reuseBranch()
    const covered = reuse.indexOf('VoltzPrivacyCover.shared.coverIfAway()')
    expect(covered).toBeGreaterThan(-1)
    expect(covered).toBeLessThan(reuse.indexOf('window.makeKeyAndVisible()'))
  })

  test('a scene that goes away detaches the cover, and a return clears the away flag', () => {
    expect(body(sceneDelegate(), /func sceneDidDisconnect\(/)).toContain('VoltzPrivacyCover.shared.detach()')
    expect(body(sceneDelegate(), /func sceneDidBecomeActive\(/)).toContain(
      'VoltzPrivacyCover.shared.didBecomeActive()',
    )
  })

  // Under scenes UIKit never calls these, so a cover left on them would never go up.
  test('the app delegate keeps none of the callbacks UIKit drops under scenes', () => {
    const source = code(read(APP_DELEGATE))
    expect(source).toContain('didFinishLaunchingWithOptions')
    for (const dead of [
      'applicationDidEnterBackground',
      'applicationDidBecomeActive',
      'applicationWillResignActive',
      'applicationWillEnterForeground',
      'open url: URL',
    ]) {
      expect(source).not.toContain(dead)
    }
  })

  // The class's explicit Objective-C name keeps its source out of the test bundle, so XCTest reaches
  // these through the runtime, and a method without @objc has no selector there.
  test('the cover declares its scene entry points to the Objective-C runtime', () => {
    const source = cover()
    expect(source).toMatch(/@objc\s+func start\(\)/)
    expect(source).toMatch(/@objc\s+func coverIfAway\(\)/)
    expect(source).toMatch(/@objc\s+func detach\(\)/)
  })

  // A window's scene is weak: a cover from a scene UIKit released has none and draws nothing.
  test('a cover is shown only in the host scene, and one from another scene is made again', () => {
    const show = body(cover(), /private func show\(\)/)
    expect(show).toMatch(/guard let scene = host\?\.windowScene else/)
    expect(show).not.toContain('cover?.windowScene')
    expect(show).toMatch(/if let stale = cover, stale\.windowScene !== scene \{\s*stale\.isHidden = true\s*cover = nil\s*\}/)
    expect(show.indexOf('stale.windowScene !== scene')).toBeLessThan(show.indexOf('makeCover(for: scene)'))
  })

  // UIKit does not order sceneDidBecomeActive against the notification React Native's 'active' comes
  // from, so the flag also clears on that notification, observed from launch.
  test('the away flag clears on the post React Native reads active from, observed from launch', () => {
    const start = body(cover(), /@objc\s+func start\(\)/)
    expect(start).toContain('forName: UIApplication.didBecomeActiveNotification')
    expect(start).toMatch(/queue: nil/)
    expect(start).toContain('self?.didBecomeActive()')

    const launch = didFinishLaunching()
    const started = launch.indexOf('VoltzPrivacyCover.shared.start()')
    expect(started).toBeGreaterThan(-1)
    expect(started).toBeLessThan(launch.lastIndexOf('return true'))

    const appState = read('node_modules/react-native/React/CoreModules/RCTAppState.mm')
    expect(body(appState, /- \(void\)startObserving/)).toContain('UIApplicationDidBecomeActiveNotification')
  })

  // System sheets anchor to the key window; the cover only ever changes isHidden.
  test('the cover never takes the key window', () => {
    const source = cover()
    expect(source).toContain('window.isHidden = false')
    expect(source).not.toMatch(/makeKey/)
  })
})

describe('deep links under scenes (I4)', () => {
  test('a cold link reaches the launch options Linking.getInitialURL reads', () => {
    const source = sceneDelegate()
    const options = body(source, /private static func launchOptions\(/)
    expect(options).toContain('options.urlContexts.first?.url')
    expect(options).toMatch(/return \[\.url: url\]/)
    expect(willConnect()).toMatch(
      /startReactNative\(\s*withModuleName: "VoltzWallet",\s*in: window,\s*launchOptions: Self\.launchOptions\(connectionOptions\)\s*\)/,
    )
  })

  test('a warm link, and one that brings a scene back, go to RCTLinkingManager', () => {
    const source = sceneDelegate()
    expect(body(source, /func scene\(_ scene: UIScene, openURLContexts URLContexts:/)).toContain('openFirst(URLContexts)')
    expect(reuseBranch().body).toContain('openFirst(connectionOptions.urlContexts)')
    const forward = body(source, /private func openFirst\(/)
    expect(forward).toContain('contexts.first')
    expect(forward).toContain('RCTLinkingManager.application(UIApplication.shared, open: context.url, options: [:])')
  })
})

describe('the notification center delegate (I5)', () => {
  // Apple's UNUserNotificationCenter.delegate page asks for it before launch finishes; RNFB's own call
  // waits for a notification nothing orders against a cold tap's delivery.
  test('it is set inside didFinishLaunching, after Firebase, before it returns', () => {
    const launch = didFinishLaunching()
    const firebase = launch.indexOf('FirebaseApp.configure()')
    const observe = launch.indexOf('RNFBMessagingUNUserNotificationCenter.sharedInstance().observe()')
    expect(firebase).toBeGreaterThan(-1)
    expect(observe).toBeGreaterThan(firebase)
    expect(observe).toBeLessThan(launch.lastIndexOf('return true'))
  })

  const SHARED_INSTANCE = /\+\s*\(\s*(?:_Nonnull\s+|nonnull\s+)?instancetype(?:\s+_Nonnull)?\s*\)\s*sharedInstance\s*;/
  const OBSERVE = /-\s*\(\s*void\s*\)\s*observe\s*;/

  test('the patterns accept either nullability spelling and refuse a rename', () => {
    expect('+ (instancetype)sharedInstance;').toMatch(SHARED_INSTANCE)
    expect('+ (_Nonnull instancetype)sharedInstance;').toMatch(SHARED_INSTANCE)
    expect('+ (instancetype)shared;').not.toMatch(SHARED_INSTANCE)
    expect('- (void)observe;').toMatch(OBSERVE)
    expect('- (void)observeAll;').not.toMatch(OBSERVE)
  })

  // The class symbol comes from the pod's library, so a rename fails the link; a changed method would
  // not, so the pod's installed header is read too.
  test("the bridging header and RNFB's own header declare the two methods the app calls", () => {
    for (const header of [BRIDGING_HEADER, RNFB_HEADER]) {
      const source = code(read(header))
      expect(source).toMatch(/@interface RNFBMessagingUNUserNotificationCenter\s*:\s*NSObject/)
      expect(source).toMatch(SHARED_INSTANCE)
      expect(source).toMatch(OBSERVE)
    }
  })

  test('both app configurations, and nothing else, compile Swift with the bridging header', () => {
    const settings = appBuildSettings()
    expect(settings).toHaveLength(2)
    for (const s of settings) {
      expect(s).toContain('SWIFT_OBJC_BRIDGING_HEADER = "VoltzWallet/VoltzWallet-Bridging-Header.h";')
    }
    expect([...read(PBXPROJ).matchAll(/SWIFT_OBJC_BRIDGING_HEADER/g)]).toHaveLength(2)
    expect(existsSync(join(ROOT, BRIDGING_HEADER))).toBe(true)
  })
})
