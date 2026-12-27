import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = join(__dirname, '..')
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

// Jest cannot run the activity, but it can read it. Comments name what the code must not do, so
// only code is searched, and the check first finds the onCreate it is about, so a moved file or a
// renamed method fails instead of passing on an empty match.
const NATIVE = join(ROOT, 'android/app/src/main/java')
const kotlin = new Map(
  readdirSync(NATIVE, { recursive: true, encoding: 'utf8' })
    .filter(path => /\.(kt|java)$/.test(path))
    .map(path => [path.replace('app/usevoltz/', ''), strip(readFileSync(join(NATIVE, path), 'utf8'))]),
)
const native = (path: string): string => {
  const text = kotlin.get(path)
  if (text === undefined) {
    throw new Error(`no ${path} among ${kotlin.size} native sources`)
  }
  return text
}
// The body of a method of a class or an object, found by the start of its signature.
const method = (path: string, signature: string): string => {
  const text = native(path)
  const at = text.indexOf(signature)
  if (at < 0) {
    throw new Error(`no ${signature} in ${path}`)
  }
  return text.slice(at + signature.length, text.indexOf('\n  }', at))
}
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
const code = native('MainActivity.kt')
const onCreate = /override fun onCreate\(savedInstanceState: Bundle\?\) \{([\s\S]*?)\n {2}\}/.exec(code)?.[1]
const SECURE = 'privacy/SecureWindow.kt'

// react-native-screens throws when the system restores its fragments, which a per-app language
// change and a return to an app killed in the background both do. The activity hands its parent no
// saved state, so the screens are drawn again from JS.
test('the activity never hands its saved state to the fragments', () => {
  expect(onCreate).toBeDefined()
  expect(onCreate).toMatch(/super\.onCreate\(null\)/)
  expect(onCreate).not.toMatch(/super\.onCreate\(savedInstanceState\)/)
})

// The window is added with the flag already on it, so the boot and the launch screen are covered
// before any JavaScript runs.
test('the activity window starts secure, before it is created', () => {
  expect(onCreate).toMatch(/^\s*SecureWindow\.onCreate\(this\)\s*super\.onCreate\(null\)/)
  expect(method(SECURE, 'fun onCreate(created: Activity) {')).toMatch(
    /activity = created\s*away = true\s*secure\(created\.window\)/,
  )
  // Whole, since a condition turned around here would leave every other rule standing over a window that
  // is never secure.
  expect(flat(method(SECURE, 'private fun secure(window: Window) {'))).toBe(
    'if (!isSecure(window)) { window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) ' +
      'if (window === activity?.window) { sentAt = null main.removeCallbacks(sent) main.post(sent) } }',
  )
  expect(flat(native(SECURE))).toContain(
    'fun isSecure(window: Window): Boolean = (window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0',
  )
})

// SecureWindow alone takes the flag off, in one place, behind every condition at once. The cover's
// Dialog is a window of its own, always secure.
test('one place clears the secure flag, and only when nothing is unknown', () => {
  const touching = [...kotlin].filter(([, text]) => text.includes('FLAG_SECURE')).map(([path]) => path)
  expect(touching.sort()).toEqual(['privacy/PrivacyCover.kt', SECURE])
  const clearing = [...kotlin].filter(([, text]) => /clearFlags|setFlags|\.flags\s*=/.test(text)).map(([path]) => path)
  expect(clearing).toEqual([SECURE])
  const secure = native(SECURE)
  expect(secure.match(/clearFlags\(/g)).toHaveLength(1)
  expect(secure).toMatch(
    /if \(window != null && mayOpen\(window\)\) \{\s*\(modals\.filter\(::isUp\) \+ window\)\.forEach \{ it\.clearFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\) \}/,
  )
  const mayOpen = /fun mayOpen\(window: Window\): Boolean =\s*([^\n]+)/.exec(secure)?.[1].split(' && ')
  expect(mayOpen).toEqual([
    'recentsBlank',
    '!away',
    'secrets.isEmpty()',
    'ordinary.any { it.rootView === window.peekDecorView() }',
  ])
  // What each reads before anything native or JS has spoken.
  expect(secure).toMatch(/private var recentsBlank = false\n/)
  expect(secure).toMatch(/private var away = true\n/)
  expect(method('privacy/PrivacyCover.kt', 'private fun showDialog(activity: Activity) {')).toMatch(
    /addFlags\(\s*WindowManager\.LayoutParams\.FLAG_SECURE or/,
  )
})

// Closing never waits and opening always does, so the frame a secret leaves in is off the screen first.
test('a change closes the window at once and opens it only after the hold', () => {
  const settle = method(SECURE, 'private fun settle() {')
  expect(settle).toMatch(/^\s*main\.removeCallbacks\(release\)/)
  expect(settle).toMatch(/if \(!mayOpen\(window\)\) \{\s*shown\.forEach\(::secure\)\s*\} else if \(shown\.any\(::isSecure\)\) \{\s*main\.postDelayed\(release, RELEASE_HOLD_MS\)/)
  const bodies = ['secretAttached', 'secretDetached', 'ordinaryAttached', 'ordinaryDetached'].map(call =>
    flat(method(SECURE, `fun ${call}(view: View) {`)),
  )
  expect(bodies).toEqual([
    'secrets.add(view) settle()',
    'secrets.remove(view) settle()',
    'ordinary.add(view) settle()',
    'ordinary.remove(view) settle()',
  ])
  expect(flat(method(SECURE, 'fun onPause() {'))).toBe('away = true settle()')
  expect(flat(method(SECURE, 'fun onPostResume() {'))).toBe('away = false settle()')
  // Nothing else empties or replaces the sets, so a secret still attached is always counted.
  expect(native(SECURE).match(/\b(?:secrets|ordinary|modals)\.(?!isEmpty|any|filter)\w+/g)!.sort()).toEqual([
    'modals.add',
    'modals.remove',
    'ordinary.add',
    'ordinary.remove',
    'secrets.add',
    'secrets.remove',
  ])
  expect(native(SECURE)).toMatch(/private val secrets = mutableSetOf<View>\(\)\n/)
  expect(Number(/RELEASE_HOLD_MS = (\d+)L/.exec(native(SECURE))?.[1])).toBeGreaterThanOrEqual(300)
})

// A leave from inside the app's own activity raises no cover, and the launcher may have the thumbnail
// before any pause. So the system is told to keep the app out of it, a refusal keeps the window secure,
// and every pause secures the window before React Native hears of it.
test('the recents thumbnail is blank however the app is left', () => {
  expect(method(SECURE, 'fun onCreate(created: Activity) {')).toMatch(/recentsBlank = blankRecents\(created\)/)
  const blank = /fun blankRecents\(created: Activity\): Boolean =\s*([\s\S]*?)\n\}/.exec(native(SECURE))?.[1]
  expect(blank).toMatch(
    /SDK_INT >= Build\.VERSION_CODES\.TIRAMISU\) \{\s*created\.setRecentsScreenshotEnabled\(false\)\s*\} else \{\s*Activity::class\.java\s*\.getMethod\("setDisablePreviewScreenshots", Boolean::class\.javaPrimitiveType\)\s*\.invoke\(created, true\)/,
  )
  expect(blank).toMatch(/\} catch \(error: Exception\) \{[\s\S]*\n\s*false\s*\}\s*$/)
  expect(method('MainActivity.kt', 'override fun onPause() {')).toMatch(
    /^\s*SecureWindow\.onPause\(\)\s*PrivacyCover\.onPause\(this\)\s*super\.onPause\(\)\s*$/,
  )
  expect(method('MainActivity.kt', 'override fun onPostResume() {')).toMatch(
    /super\.onPostResume\(\)\s*PrivacyCover\.onPostResume\(\)\s*SecureWindow\.onPostResume\(\)/,
  )
})

// A Modal is a window of its own and copies the flag once, so it is kept in step with the activity's: a
// sheet open under another app's translucent activity would otherwise be in the recents thumbnail.
test('a Modal window opens and closes to screenshots with the activity window', () => {
  const secure = native(SECURE)
  expect(secure).toMatch(
    /onExtraWindowCreate\(window: Window\) \{\s*modals\.add\(window\)\s*settle\(\)\s*\}\s*override fun onExtraWindowDestroy\(window: Window\) \{\s*modals\.remove\(window\)\s*\}/,
  )
  expect(method(SECURE, 'private fun settle() {')).toMatch(/val shown = modals\.filter\(::isUp\) \+ window\n/)
  expect(secure).toMatch(/fun isUp\(window: Window\): Boolean = window\.peekDecorView\(\)\?\.parent != null\n/)
})

// The views count themselves by being attached, and a secret that arrives in an open window is not
// drawn until the flag has had time to hold.
test('the secret view counts itself on attach and draws nothing in a window that is not secure', () => {
  const views = native('privacy/SecureViews.kt')
  const [secret, ordinary] = views.split('internal class OrdinaryView(')
  expect(secret).toMatch(/onAttachedToWindow\(\) \{\s*super\.onAttachedToWindow\(\)\s*SecureWindow\.secretAttached\(this\)/)
  expect(secret).toMatch(/onDetachedFromWindow\(\) \{\s*super\.onDetachedFromWindow\(\)\s*SecureWindow\.secretDetached\(this\)/)
  expect(secret).toMatch(
    /dispatchDraw\(canvas: Canvas\) \{\s*val wait = SecureWindow\.untilDrawable\(\)\s*if \(wait > 0\) \{\s*postInvalidateDelayed\(wait\)\s*return\s*\}\s*super\.dispatchDraw\(canvas\)/,
  )
  expect(ordinary).toMatch(/onAttachedToWindow\(\) \{\s*super\.onAttachedToWindow\(\)\s*SecureWindow\.ordinaryAttached\(this\)/)
  expect(ordinary).toMatch(/onDetachedFromWindow\(\) \{\s*super\.onDetachedFromWindow\(\)\s*SecureWindow\.ordinaryDetached\(this\)/)
  // The wait counts from the traversal that sends the flag. Until that one ran, a secret waits whole.
  expect(flat(method(SECURE, 'fun untilDrawable(): Long {'))).toBe(
    'val window = activity?.window ?: return SETTLE_MS val at = sentAt ' +
      'return if (at != null && isSecure(window)) at + SETTLE_MS - SystemClock.uptimeMillis() else SETTLE_MS',
  )
  expect(native(SECURE)).toMatch(/private var sentAt: Long\? = null\n/)
  expect(native(SECURE)).toMatch(/private val sent = Runnable \{ sentAt = SystemClock\.uptimeMillis\(\) \}\n/)
  expect(native(SECURE).match(/sentAt =/g)).toHaveLength(2)
  expect(Number(/SETTLE_MS = (\d+)L/.exec(native(SECURE))?.[1])).toBeGreaterThanOrEqual(100)
})

// One call registers both views and the watch over the Modal windows, so a build without the guard has
// nothing that opens the window either, and JS asks for the views by the names they register under.
test('the guard and what opens the window are registered together, under the names JS asks for', () => {
  expect(native('privacy/NativeVoltzPrivacyPackage.kt')).toMatch(
    /createViewManagers\([^{]*\{\s*reactContext\.addExtraWindowEventListener\(SecureWindow\.modalWindows\)\s*return listOf\(SecretViewManager\(\), OrdinaryViewManager\(\)\)\s*\}/,
  )
  const names = [...native('privacy/SecureViews.kt').matchAll(/getName\(\): String = "(\w+)"/g)].map(match => match[1])
  const asked = strip(readFileSync(join(ROOT, 'src/components/SecretScreen.tsx'), 'utf8'))
  expect([...asked.matchAll(/requireNativeComponent<ViewProps>\('(\w+)'\)/g)].map(match => match[1])).toEqual(names)
  expect(names).toEqual(['VoltzSecretView', 'VoltzOrdinaryView'])
})

// FLAG_SECURE stops a capture, not an accessibility service reading the text. From Android 14 the
// decor's mark, which every view of the window inherits, leaves the words and the passphrase to the
// services declared as accessibility tools. It is set once and nothing else in the app sets it, so it
// holds while the window is open to screenshots too.
test('the window is accessibility data sensitive from Android 14, whether it is secure or not', () => {
  expect(onCreate).toMatch(
    /if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.UPSIDE_DOWN_CAKE\) \{\s*window\.decorView\.setAccessibilityDataSensitive\(View\.ACCESSIBILITY_DATA_SENSITIVE_YES\)\s*\}/,
  )
  const marking = [...kotlin].flatMap(([path, text]) =>
    [...text.matchAll(/accessibilityDataSensitive|ACCESSIBILITY_DATA_SENSITIVE_(AUTO|NO)/gi)].map(match => [path, match[0]]),
  )
  expect(marking).toEqual([['MainActivity.kt', 'AccessibilityDataSensitive']])
})

// The mark is the activity window's, and a React Native Modal is a window of its own, so the modules
// that draw the recovery words or a passphrase open none, and the modules that open one import none of
// them and draw no secure field. Imports are read one level deep.
const SRC = join(ROOT, 'src')
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? sources(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  )
const files = new Map(sources(SRC).map(file => [file, strip(readFileSync(file, 'utf8'))]))
const imports = (file: string): string[] =>
  [...files.get(file)!.matchAll(/from '(\.{1,2}\/[^']+)'/g)]
    .map(match => resolve(dirname(file), match[1]))
    .flatMap(base => [`${base}.tsx`, `${base}.ts`].filter(candidate => files.has(candidate)))
const name = (file: string): string => relative(SRC, file).replace(/\.tsx?$/, '')
const drawsModal = (file: string): boolean => files.get(file)!.includes('<Modal')
const opensModal = (file: string): boolean => drawsModal(file) || imports(file).some(drawsModal)
const WORDS = [
  'components/SeedWordGrid',
  'components/PassphraseField',
  'screens/AddWalletScreen',
  'screens/BackupScreen',
  'screens/VerifyBackupScreen',
  'screens/RecoveryPhraseScreen',
  'screens/PassphraseScreen',
  'screens/ImportScreen',
  'screens/PasskeyWordsScreen',
]

test('no Modal window draws the recovery words or a passphrase', () => {
  const words = [...files.keys()].filter(file => WORDS.includes(name(file)))
  expect(words.map(name).sort()).toEqual([...WORDS].sort())
  const openers = [...files.keys()].filter(opensModal)
  expect(openers.map(name)).toContain('components/Sheet')
  for (const file of words) {
    expect([name(file), opensModal(file)]).toEqual([name(file), false])
    expect([name(file), imports(file).filter(opensModal).map(name)]).toEqual([name(file), []])
  }
  for (const file of openers) {
    expect([name(file), imports(file).filter(dep => WORDS.includes(name(dep))).map(name)]).toEqual([name(file), []])
    expect([name(file), files.get(file)!.includes('secureTextEntry')]).toEqual([name(file), false])
  }
})

// The native guard secures the activity's window, which a Modal is not, so no Modal holds a screen
// that asks for the guard, the PIN pad included.
test('no Modal window holds a screen with a secret', () => {
  const guarded = [...files.keys()].filter(file => files.get(file)!.includes('<SecretScreen>'))
  expect(guarded.map(name)).toContain('screens/PinScreen')
  expect(guarded.filter(opensModal).map(name)).toEqual([])
  const openers = [...files.keys()].filter(drawsModal)
  for (const file of openers) {
    expect([name(file), imports(file).filter(dep => guarded.includes(dep)).map(name)]).toEqual([name(file), []])
  }
})

// A comment ends at its first `-->`; splitting on the markers drops each one whole, so a commented
// activity or filter neither counts nor hides the real one.
const androidManifest = (): string =>
  readFileSync(join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
    .split('<!--')
    .map((part, index) => {
      if (index === 0) return part
      const end = part.indexOf('-->')
      return end < 0 ? '' : part.slice(end + 3)
    })
    .join('')

// An empty affinity leaves the task nothing another app's activity can match, and singleTask still
// finds the one activity by its component, so a lightning: link reaches the running app.
test('the one activity has no task affinity and keeps singleTask and its lightning: filter', () => {
  const activities = [...androidManifest().matchAll(/<activity\b([\s\S]*?)<\/activity>/g)].map(match => match[1])
  expect(activities).toHaveLength(1)
  const [main] = activities
  expect(main).toMatch(/android:name="\.MainActivity"/)
  expect(main).toMatch(/android:launchMode="singleTask"/)
  expect(main).toMatch(/android:taskAffinity=""/)
  expect(main).toMatch(/<data android:scheme="lightning" \/>/)
  // A site's sign-in button opens keyauth: (LUD-17), which reaches the same running instance.
  expect(main).toMatch(/<data android:scheme="keyauth" \/>/)
})

// An NFC card opens the app only through the link it carries. A text/plain type, or the tech and tag
// actions, would offer the wallet for every card there is, none of which Linking reads. A keyauth: card
// would open a sign-in nobody asked for.
test('an NFC card reaches the activity as a lightning: link and nothing else', () => {
  const filters = [...androidManifest().matchAll(/<intent-filter\b[^>]*>([\s\S]*?)<\/intent-filter>/g)].map(found => found[1]!)
  expect(filters.length).toBeGreaterThan(1)
  const nfc = filters.filter(filter => filter.includes('android.nfc.action.'))
  expect(nfc).toHaveLength(1)
  expect([...nfc[0]!.matchAll(/<(\w+) android:(\w+)="([^"]+)" \/>/g)].map(found => found.slice(1))).toEqual([
    ['action', 'name', 'android.nfc.action.NDEF_DISCOVERED'],
    ['category', 'name', 'android.intent.category.DEFAULT'],
    ['data', 'scheme', 'lightning'],
  ])
})

// NotificationChannel does not exist below Android 8 and minSdk is 24, so the class may be touched only
// after the version check, and nowhere else in the app's own code.
test('a notification channel is created on Android 8 and later only', () => {
  const body = flat(method('MainApplication.kt', 'private fun createNotificationChannel() {'))
  expect(body).toMatch(/^if \(Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.O\) \{ return \} /)
  expect(body).toContain('NotificationChannel(id,')
  const users = [...kotlin].filter(([, text]) => /\bNotificationChannel\(/.test(text)).map(([path]) => path)
  expect(users).toEqual(['MainApplication.kt'])
})

// A foldable's two displays can differ in density, and Android makes again an activity that does not
// declare a change it meets: the app starts over at the lock and what was typed is gone.
test('a fold, a rotation or a window of another size or density never makes the activity again', () => {
  const manifest = readFileSync(join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const activity = /<activity\s+android:name="\.MainActivity"[^>]*>/.exec(manifest)?.[0] ?? ''
  const handled = /android:configChanges="([^"]*)"/.exec(activity)?.[1].split('|') ?? []
  expect(handled).toEqual(
    expect.arrayContaining(['density', 'orientation', 'screenLayout', 'screenSize', 'smallestScreenSize']),
  )
})

// React Native learns a window's size only when its pixels change, so an activity that stays through a
// new density sends the size again, after super has read the density.
test('the activity sends the window its size again once React Native has the new density', () => {
  expect(method('MainActivity.kt', 'override fun onConfigurationChanged(newConfig: Configuration) {')).toMatch(
    /^\s*super\.onConfigurationChanged\(newConfig\)\s*WindowSize\.sendAgain\(this\)/,
  )
  expect(flat(method('display/WindowSize.kt', 'private fun visit(view: View) {'))).toBe(
    'if (view is ReactRootView) { view.requestLayout() } ' +
      'if (view is ReactModalHostView) { val root = view.getChildAt(0)?.parent ' +
      'if (root is ReactModalHostView.DialogRootViewGroup && root.width > 0) { root.updateState(root.width, root.height) } } ' +
      'if (view is ViewGroup) { for (index in 0 until view.childCount) { view.getChildAt(index)?.let { visit(it) } } }',
  )
})
