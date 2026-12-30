// Reads the system's navigation bar under the app on the emulator adb is connected to: its colour, the colour of its
// buttons and whether the two can be told apart. The app is the one already installed, started from its own launcher
// activity and driven by its own screens.
//
//   node nav-probe/run.mjs <out folder>
//
// Every row of lib/plan.mjs ends in rows.json as OK, INVALID or MISSING. Only an OK row carries a verdict: the
// phone's mode, the kind of navigation, the app's theme, the window in front and the absence of a system dialog are
// all read back from the device around the photo, and a row where one of them is not what it says is INVALID.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { contrast, flat, lightOf, measure } from './lib/measure.mjs'
import { plan } from './lib/plan.mjs'
import { barIn, decidedIn, dialogsIn, flagsOf, focusIn, nodesIn, sizeIn, windowsIn } from './lib/windows.mjs'

const out = resolve(process.argv[2])
mkdirSync(join(out, 'dumps'), { recursive: true })
const passing = mkdtempSync(join(tmpdir(), 'nav-'))
const PACKAGE = 'app.usevoltz'
const SETTINGS = 'com.android.settings'
const PIN = '123456'
const later = promisify(execFile)

const adb = (...args) => {
  const done = spawnSync('adb', args, { encoding: 'utf8', timeout: 90_000, maxBuffer: 1 << 27 })
  return `${done.stdout ?? ''}${done.stderr ?? ''}`
}
const shell = (...args) => adb('shell', ...args.map(String))
// NAV_PACE shortens every wait, for a rehearsal against a stand-in for adb.
const PACE = Number(process.env.NAV_PACE ?? 1)
const sleep = ms => new Promise(done => setTimeout(done, ms * PACE))
const log = (...said) => console.log(new Date().toISOString().slice(11, 19), ...said)

// ---- The recovery words -------------------------------------------------------------------------------------------
// While a step that draws them can be on screen, nothing reads the screen: no photo and no tree. It is raised before
// the tap that leads there and lowered only once the process that drew them is gone.
let wordsMayShow = false
const refuseOnWords = () => {
  if (wordsMayShow) {
    throw new Error('the screen is not read while the recovery words can be on it')
  }
}

// ---- The phone ----------------------------------------------------------------------------------------------------
const api = Number(shell('getprop', 'ro.build.version.sdk').trim())
const screen = sizeIn(shell('wm', 'size'))
const notes = []
const note = text => {
  notes.push(text)
  log('note:', text)
}

const DUMP = '/data/local/tmp/nav.xml'
function tree() {
  refuseOnWords()
  // The old file goes first, or a dump that fails would be read as the screen before it.
  shell(`rm -f ${DUMP}; uiautomator dump ${DUMP} 2>&1`)
  return nodesIn(adb('exec-out', 'cat', DUMP))
}
const says = text => node => node.texts.some(t => t.toLowerCase() === text.toLowerCase())
// The tree the last wait ended on, so what it found is judged on the same reading.
let lastTree = null
async function waitFor(texts, seconds) {
  const any = [texts].flat()
  const until = Date.now() + seconds * 1000
  do {
    const nodes = (lastTree = tree())
    const found = nodes && any.find(text => nodes.some(says(text)))
    if (found) {
      return found
    }
    if (nodes) {
      await dismissDialogs()
    }
    await sleep(700)
  } while (Date.now() < until)
  return null
}
const press = ({ left, right, top, bottom }) => shell('input', 'tap', Math.round((left + right) / 2), Math.round((top + bottom) / 2))

// A row further down a list is brought up with a drag. The last match is the lowest one, which is the tab when a
// page above it says the same word.
async function tapText(text, { drags = 0, pkg = PACKAGE } = {}) {
  for (let turn = 0; turn <= drags; turn++) {
    const hits = ((await waitFor(text, turn ? 3 : 25)) && tree()?.filter(n => n.pkg === pkg && n.enabled && says(text)(n))) || []
    const hit = hits.sort((a, b) => a.box.top - b.box.top).at(-1)
    if (hit) {
      press(hit.box)
      await sleep(1200)
      return
    }
    const x = Math.round(screen.width * 0.3)
    shell('input', 'swipe', x, Math.round(screen.height * 0.75), x, Math.round(screen.height * 0.35), 400)
    await sleep(900)
  }
  throw new Error(`nothing on screen says "${text}"`)
}

function look() {
  const windows = shell('dumpsys', 'window', 'windows')
  const displays = shell('dumpsys', 'window', 'displays')
  const all = windowsIn(windows)
  return {
    raw: `${windows}\n${displays}`,
    displays,
    focus: focusIn(displays, windows),
    dialogs: dialogsIn(all),
    bar: barIn(all, displays, screen),
    app: all.filter(w => w.title.includes(PACKAGE)).map(flagsOf),
  }
}

// "Wait" keeps the program that is slow, and the others are what is left when it has already ended.
const ANSWERS = ['Wait', 'Close app', 'Close', 'OK']
const dismissed = []
async function dismissDialogs() {
  for (let turn = 0; turn < 4; turn++) {
    const { dialogs } = look()
    if (!dialogs.length) {
      return true
    }
    dismissed.push(...dialogs)
    log('a system dialog is up:', dialogs.join(', '))
    const nodes = tree() ?? []
    const answer = ANSWERS.map(text => nodes.find(n => n.pkg !== PACKAGE && says(text)(n))).find(Boolean)
    if (answer) {
      press(answer.box)
    } else {
      shell('am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS')
    }
    await sleep(2500)
  }
  return !look().dialogs.length
}

// ---- The phone's own mode -----------------------------------------------------------------------------------------
// Both what the service holds and the configuration it handed out, since only the second one is what windows draw by.
function phoneMode() {
  const held = shell('cmd', 'uimode', 'night').match(/Night mode: (\w+)/)?.[1] ?? null
  const given = shell('am', 'get-config').match(/-(night|notnight)-/)?.[1] ?? null
  const mode = held === 'yes' && given !== 'notnight' ? 'dark' : held === 'no' && given !== 'night' ? 'light' : null
  return { mode, held, given }
}
const nightLog = []
const nightSay = (way, said) => {
  nightLog.push(`${new Date().toISOString()} ${way}\n${String(said).trim()}\n`)
  writeFileSync(join(out, 'night.log'), nightLog.join('\n'))
}
async function restart() {
  adb('reboot')
  await sleep(15_000)
  adb('wait-for-device')
  for (let i = 0; i < 90 && shell('getprop', 'sys.boot_completed').trim() !== '1'; i++) {
    await sleep(3000)
  }
  await sleep(20_000)
  wake()
}
function wake() {
  shell('svc', 'power', 'stayon', 'true')
  shell('settings', 'put', 'system', 'screen_off_timeout', 1_800_000)
  shell('input', 'keyevent', 'KEYCODE_WAKEUP')
  shell('wm', 'dismiss-keyguard')
}
// Android 10 takes the command and changes nothing until the setup wizard is marked complete, which its service
// learns from a change of the flag and not from its value (UiModeManagerService, mSetupWizardComplete). The restart
// is what is left when neither turns it: the service reads the stored mode as it starts.
const WAYS = [
  { name: 'cmd uimode night', turn: async dark => nightSay('cmd', shell('cmd', 'uimode', 'night', dark ? 'yes' : 'no')) },
  {
    name: 'setup marked complete, then cmd uimode night',
    turn: async dark => {
      nightSay('setup flag before', `user_setup_complete ${shell('settings', 'get', 'secure', 'user_setup_complete')} device_provisioned ${shell('settings', 'get', 'global', 'device_provisioned')} ${shell('dumpsys', 'uimode')}`)
      shell('settings', 'put', 'secure', 'user_setup_complete', 0)
      await sleep(1500)
      shell('settings', 'put', 'secure', 'user_setup_complete', 1)
      await sleep(2500)
      nightSay('cmd after the flag', shell('cmd', 'uimode', 'night', dark ? 'yes' : 'no'))
      nightSay('service', adb('logcat', '-d', '-s', 'UiModeManager:*', 'UiModeManagerService:*').slice(-3000))
    },
  },
  {
    name: 'ui_night_mode stored, then a restart',
    restarts: true,
    turn: async dark => {
      nightSay('root', adb('root'))
      await sleep(4000)
      adb('wait-for-device')
      shell('settings', 'put', 'secure', 'ui_night_mode', dark ? 2 : 1)
      shell('setprop', 'persist.sys.theme', dark ? 2 : 1)
      await restart()
      nightSay('after the restart', `${shell('settings', 'get', 'secure', 'ui_night_mode')} ${shell('dumpsys', 'uimode')}`)
    },
  },
]
let way = 0
async function setPhone(mode, { live = false } = {}) {
  for (; way < WAYS.length; way++) {
    if (live && WAYS[way].restarts) {
      throw new Error('this phone changes its mode only with a restart, so an open app never sees it change')
    }
    if (phoneMode().mode !== mode) {
      await WAYS[way].turn(mode === 'dark')
    }
    for (let i = 0; i < 12; i++) {
      if (phoneMode().mode === mode) {
        await sleep(2500)
        return
      }
      await sleep(1000)
    }
    note(`the phone did not turn ${mode} by ${WAYS[way].name}: ${JSON.stringify(phoneMode())}`)
  }
  way = WAYS.length - 1
  throw new Error(`the phone never turned ${mode}`)
}

// ---- The kind of navigation ---------------------------------------------------------------------------------------
const BARS = { buttons: 'com.android.internal.systemui.navbar.threebutton', gestures: 'com.android.internal.systemui.navbar.gestural' }
function navMode() {
  const list = shell('cmd', 'overlay', 'list')
  const on = Object.keys(BARS).filter(nav => list.split('\n').some(line => line.includes('[x]') && line.trim().endsWith(BARS[nav])))
  const stored = shell('settings', 'get', 'secure', 'navigation_mode').trim()
  return { mode: on.length === 1 ? on[0] : { 0: 'buttons', 2: 'gestures' }[stored] ?? null, on, stored }
}
async function setNav(nav) {
  shell('cmd', 'overlay', 'enable-exclusive', '--category', BARS[nav])
  for (let i = 0; i < 20 && navMode().mode !== nav; i++) {
    await sleep(1000)
  }
  await sleep(6000)
  await dismissDialogs()
}

// ---- The app ------------------------------------------------------------------------------------------------------
const files = command => shell('run-as', PACKAGE, 'sh', '-c', `'${command}'`)
const heldTheme = () => files('cat files/settings.json 2>/dev/null').match(/"appearance"\s*:\s*"(\w+)"/)?.[1] ?? null
function writeTheme(theme) {
  shell('am', 'force-stop', PACKAGE)
  files(`mkdir -p files && echo "{\\"appearance\\":\\"${theme}\\"}" > files/settings.json`)
  if (heldTheme() !== theme) {
    throw new Error(`the app's settings file did not take ${theme}`)
  }
}
const start = () => shell('am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`)
const WELCOME = ['Create with passkey', 'Create wallet']
async function openWelcome() {
  start()
  if (!(await waitFor(WELCOME, 90))) {
    note('the first page was not read, its row stands on the photo alone')
  }
  // The splash fades over the page after its words are in the tree.
  await sleep(4000)
}
async function openControl() {
  shell('am', 'force-stop', SETTINGS)
  shell('am', 'start', '-W', '-a', 'android.settings.SETTINGS')
  await sleep(8000)
}

// ---- Photos -------------------------------------------------------------------------------------------------------
function screencap() {
  refuseOnWords()
  return execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 27, timeout: 60_000 })
}
// The emulator's own picture of the display, taken outside the phone, which holds the windows a screenshot leaves
// black. The app keeps its window secure from the start until a page is up, and on every PIN.
let shots = 0
async function hostPhoto() {
  refuseOnWords()
  const file = join(passing, `${++shots}.png`)
  await later('adb', ['emu', 'screenrecord', 'screenshot', file], { timeout: 20_000 })
  for (let i = 0; i < 60; i++) {
    if (existsSync(file)) {
      const png = readFileSync(file)
      if (png.length > 50 && png.subarray(-8, -4).toString('latin1') === 'IEND') {
        rmSync(file)
        return png
      }
    }
    await sleep(50)
  }
  throw new Error('the emulator wrote no picture')
}
let hostWorks = false
async function tryHost() {
  // Against a screen both can take, so a picture that is not the display's is not trusted later.
  try {
    const bar = look().bar.rect
    const [a, b] = [measure(screencap(), bar, screen), measure(await hostPhoto(), bar, screen)]
    hostWorks = contrast(...[a, b].map(m => rgb(m.barColour))) < 1.1 && Math.abs(lightOf(a.ground) - lightOf(b.ground)) < 12 && a.verdict === b.verdict
    note(`the emulator's own picture ${hostWorks ? 'agrees' : 'does not agree'} with a screenshot: ${JSON.stringify({ a, b })}`)
  } catch (err) {
    note(`the emulator's own picture does not work here: ${err.message}`)
  }
}
const rgb = colour => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16))

// ---- Rows ---------------------------------------------------------------------------------------------------------
const owed = plan(api)
const rows = new Map()
const full = name => `api${api}-${name}`
function save() {
  const all = owed.map(r => rows.get(r.name) ?? { ...r, status: 'MISSING', verdict: null, problems: ['never reached'] })
  writeFileSync(join(out, 'rows.json'), JSON.stringify({ api, screen, build: shell('getprop', 'ro.build.fingerprint').trim(), hostWorks, notes, dismissed, rows: all }, null, 1))
  return all
}
function put(want, reading, problems, facts) {
  const row = { ...want, status: problems.length ? 'INVALID' : 'OK', verdict: null, problems, ...facts }
  // A reading taken under the wrong conditions is kept apart, where nothing takes it for the row's own.
  if (problems.length) {
    row.unusedReading = reading
  } else {
    Object.assign(row, reading)
  }
  rows.set(want.name, row)
  save()
  log(row.name, row.status, row.verdict ?? '', row.barColour ?? '', row.buttonColour ?? '', row.contrast ?? '', problems.join('; '))
  return row
}

// What has to be true of the phone, the bar and the app for a photo to be the row it is named after.
function conditions(want, seen, reading) {
  const problems = []
  const phone = phoneMode()
  const nav = navMode()
  if (phone.mode !== want.phone) {
    problems.push(`the phone is ${JSON.stringify(phone)} and the row is phone ${want.phone}`)
  }
  if (nav.mode !== want.nav) {
    problems.push(`the navigation is ${JSON.stringify(nav)} and the row is ${want.nav}`)
  }
  if (seen.dialogs.length) {
    problems.push(`a system dialog is over it: ${seen.dialogs.join(', ')}`)
  }
  if (!seen.bar.rect) {
    problems.push(`the bar's rectangle was not read: ${JSON.stringify(seen.bar)}`)
  } else if (seen.bar.visible === false) {
    problems.push('the system says the bar is hidden')
  }
  const front = want.app === null ? SETTINGS : PACKAGE
  if (!seen.focus?.title.includes(front)) {
    problems.push(`${seen.focus?.title ?? 'nothing'} is in front and not ${front}`)
  }
  const theme = want.app === null ? null : heldTheme()
  if (want.app !== null && theme !== (want.name.includes('-follow-') ? 'system' : want.app)) {
    problems.push(`the app holds the theme ${theme}`)
  }
  // The page's ground says which theme is drawn. A sheet dims it, so there the app's windows are counted instead.
  const page = want.page ?? want.app ?? want.phone
  if (want.sheet) {
    if (seen.app.length < 2) {
      problems.push('no window over the app, so no sheet')
    }
  } else if (reading) {
    const light = lightOf(reading.ground)
    if (page === 'dark' ? light > 70 : light < 200) {
      problems.push(`the page is ${reading.ground} and not ${page}`)
    }
  }
  return { problems, facts: { phoneAsserted: phone, navAsserted: nav, appHolds: theme } }
}

async function take(name, { expect = [], absent = [] } = {}) {
  const want = owed.find(r => r.name === full(name))
  if (!want) {
    return null
  }
  const extra = []
  if (expect.length) {
    await waitFor(expect, 25)
    const nodes = lastTree
    if (!nodes) {
      note(`${name}: the tree could not be read, so its words were not checked`)
    } else {
      extra.push(...(expect.some(t => nodes.some(says(t))) ? [] : [`none of ${expect.join(', ')} is on screen`]))
      extra.push(...absent.filter(t => nodes.some(says(t))).map(t => `"${t}" is on screen and should not be`))
    }
  }
  let seen, png, reading, source, problem
  for (let turn = 0; turn < 6; turn++) {
    await dismissDialogs()
    problem = null
    seen = look()
    try {
      const secure = seen.app.find(w => w.id === seen.focus?.id)?.secure ?? false
      if (secure && !hostWorks) {
        throw new Error('the window is secure, and the picture the emulator takes is not to be trusted here')
      }
      source = secure ? 'emulator' : 'screencap'
      const once = async () => (secure ? hostPhoto() : screencap())
      const first = measure(await once(), seen.bar.rect, screen)
      await sleep(900)
      png = await once()
      reading = measure(png, seen.bar.rect, screen)
      // The buttons cross from one tone to the other over a moment, and a photo inside it is neither.
      if (first.barColour !== reading.barColour || first.buttonColour !== reading.buttonColour) {
        problem = 'the bar was still changing'
      } else if (flat(png)) {
        problem = 'the photo is one flat colour'
      }
    } catch (err) {
      problem = err.message
    }
    const after = look()
    if (after.dialogs.length) {
      problem = `a system dialog came up during the photo: ${after.dialogs.join(', ')}`
    }
    if (!problem) {
      break
    }
    await sleep(1500)
  }
  const { problems, facts } = conditions(want, seen, reading)
  const systemui = shell('dumpsys', 'activity', 'service', 'com.android.systemui')
  if (png) {
    writeFileSync(join(out, `${want.name}.png`), png)
  }
  writeFileSync(join(out, 'dumps', `${want.name}.txt`), seen.raw)
  return put(want, reading, [...(problem ? [problem] : []), ...problems, ...extra], {
    ...facts,
    source,
    file: png ? `${want.name}.png` : null,
    bar: seen.bar,
    focus: seen.focus,
    windows: seen.app,
    decided: decidedIn(seen.displays, systemui),
  })
}

// ---- Cold start ---------------------------------------------------------------------------------------------------
// Photographs a launch from its first moment until the page is up. It starts over the system Settings, whose ground is
// light, so the first dark frame is the app's. The focus is read by a loop of its own, beside the photos.
async function takeSplash() {
  const wants = ['buttons-splash-first', 'buttons-splash-last'].map(n => owed.find(r => r.name === full(n)))
  await openControl()
  await dismissDialogs()
  const before = look()
  const heard = []
  const began = Date.now()
  const ears = spawn('adb', ['shell', `while :; do dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'; echo end; done`])
  ears.stdout.on('data', data => heard.push({ at: Date.now() - began, text: String(data) }))
  const frames = []
  try {
    if (!hostWorks) {
      throw new Error('the window is secure during a launch, and the picture the emulator takes is not to be trusted here')
    }
    spawn('adb', ['shell', 'am', 'start', '-n', `${PACKAGE}/.MainActivity`], { stdio: 'ignore' })
    let dark = false
    while (Date.now() - began < 60_000) {
      const at = Date.now() - began
      const png = await hostPhoto()
      const reading = measure(png, before.bar.rect, screen)
      const light = lightOf(reading.ground)
      const front = heard.filter(h => h.at <= at + 400).map(h => h.text).join('').lastIndexOf(PACKAGE) >= 0
      frames.push({ at, light, front, png, reading })
      dark ||= light < 60
      if (dark && light > 200) {
        break
      }
    }
  } catch (err) {
    note(`the launch was not photographed: ${err.message}`)
  } finally {
    ears.kill()
  }
  const line = frames.map(({ at, light, front, reading }) => ({ at, front, page: Math.round(light), bar: reading.barColour, button: reading.buttonColour, contrast: reading.contrast }))
  writeFileSync(join(out, 'splash.json'), JSON.stringify(line, null, 1))
  const dark = frames.filter(f => f.front && f.light < 60)
  const ended = frames.at(-1)?.light > 200
  for (const [want, frame] of [[wants[0], dark[0]], [wants[1], dark.at(-1)]]) {
    if (!frame) {
      put(want, null, ['no frame of the splash was photographed'], { frames: line.length })
      continue
    }
    writeFileSync(join(out, `${want.name}.png`), frame.png)
    const seen = { ...look(), dialogs: before.dialogs, bar: before.bar }
    const { problems, facts } = conditions(want, seen, frame.reading)
    put(want, frame.reading, [...problems, ...(ended ? [] : ['the page never followed'])], {
      ...facts, source: 'emulator', file: `${want.name}.png`, bar: before.bar, msAfterStart: frame.at, frames: line.length,
    })
  }
}

// ---- A wallet of this emulator's own ------------------------------------------------------------------------------
async function typePin() {
  const nodes = tree() ?? []
  const keys = [...PIN].map(digit => nodes.find(n => n.pkg === PACKAGE && says(digit)(n)))
  if (keys.some(key => !key)) {
    throw new Error('the keypad was not read')
  }
  for (const key of keys) {
    press(key.box)
    await sleep(250)
  }
  await sleep(1500)
}
const HOME = ['Buy']
const registry = () => files('ls -l files/wallets.json 2>/dev/null').trim()

// The step with the words is passed without looking at it. Its one control under the title is the button that says
// they were written down, so taps go down the middle of the screen until the app's list of wallets is on the disk.
// The app is then ended, and it opens again on the PIN step.
async function makeWallet() {
  shell('pm', 'clear', PACKAGE)
  allow()
  writeTheme('dark')
  await openWelcome()
  const nodes = tree() ?? []
  const words = ['Use words instead', 'Create wallet'].map(text => nodes.find(says(text))).find(Boolean)
  if (!words) {
    throw new Error('the first page shows no way to a wallet with words')
  }
  const before = registry()
  wordsMayShow = true
  let stored = false
  try {
    press(words.box)
    await sleep(8000)
    for (let sweep = 0; sweep < 4 && !stored; sweep++) {
      if (sweep) {
        const x = Math.round(screen.width / 2)
        shell('input', 'swipe', x, Math.round(screen.height * 0.75), x, Math.round(screen.height * 0.3), 400)
        await sleep(1500)
      }
      for (let y = 0.4; y < 0.93 && !stored; y += 0.04) {
        shell('input', 'tap', Math.round(screen.width / 2), Math.round(screen.height * y))
        await sleep(900)
        stored = registry() !== before
      }
    }
    // The list is on the disk before the last of the write is.
    await sleep(stored ? 8000 : 0)
  } finally {
    shell('am', 'force-stop', PACKAGE)
    await sleep(1500)
    wordsMayShow = Boolean(shell('pidof', PACKAGE).trim())
  }
  if (!stored) {
    throw new Error('the wallet was never stored')
  }
  start()
  if (!(await waitFor('Create a PIN', 90))) {
    throw new Error('the PIN step never came')
  }
  await sleep(4000)
  await typePin()
  if (!(await waitFor('Confirm the PIN', 15))) {
    throw new Error('the PIN was not asked again')
  }
  await typePin()
  if (!(await waitFor(HOME, 60))) {
    throw new Error('Home never came after the PIN')
  }
}
async function backHome() {
  for (let i = 0; i < 6; i++) {
    const nodes = tree()
    if (!nodes) {
      await sleep(1500)
      continue
    }
    const inside = nodes.some(n => ['Same as system', 'Legal', 'Recovery phrase', 'Continue to Bitrefill', 'Gallery'].some(t => says(t)(n)))
    if (!inside && nodes.some(says('Buy'))) {
      return
    }
    shell('input', 'keyevent', 'KEYCODE_BACK')
    await sleep(2000)
  }
  throw new Error('Home never came back')
}
const allow = () => ['CAMERA', 'POST_NOTIFICATIONS'].forEach(p => shell('pm', 'grant', PACKAGE, `android.permission.${p}`))

async function walkWallet() {
  try {
    await makeWallet()
  } catch (err) {
    note(`first try at a wallet: ${err.message}`)
    await makeWallet()
  }
  await tapText('Menu')
  await tapText('Appearance', { drags: 3 })
  const page = { expect: ['Same as system'] }
  await take('appearance-dark', page)
  // The rows a person taps, and the app's own handler behind them. Nothing outside the app changes its theme.
  for (const [choice, name] of [['Light', 'appearance-to-light'], ['Dark', 'appearance-to-dark'], ['Light', 'appearance-to-light-again']]) {
    await tapText(choice)
    await sleep(3500)
    await take(name, page)
  }
  await stage('home after the change', async () => {
    await backHome()
    await take('home-after-light', { expect: HOME, absent: ['Same as system'] })
  })
  shell('am', 'force-stop', PACKAGE)
  start()
  if (!(await waitFor('Enter your PIN', 90))) {
    throw new Error('the lock never came')
  }
  await sleep(4000)
  await take('lock-light', { expect: ['Enter your PIN'] })
  await typePin()
  if (!(await waitFor(HOME, 60))) {
    throw new Error('Home never came after the lock')
  }
  await sleep(3000)
  await take('home-light', { expect: HOME })
  await stage('history', async () => {
    await tapText('History')
    await sleep(2500)
    await take('history-light', { expect: HOME })
    await tapText('Home')
  })
  await stage('sheet', async () => {
    await tapText('Menu')
    await tapText('Gift cards and top-ups', { drags: 3 })
    await sleep(2500)
    await take('sheet-light', { expect: ['Continue to Bitrefill'] })
  })
  await stage('camera', async () => {
    await backHome()
    await tapText('Scan')
    await sleep(4000)
    await take('camera-light', { expect: ['Gallery', 'Paste', 'Type'] })
  })
  await stage('relock', async () => {
    await backHome()
    shell('input', 'keyevent', 'KEYCODE_HOME')
    // Past the two minutes after which the app asks the PIN again.
    await sleep(128_000)
    start()
    await waitFor('Enter your PIN', 40)
    await sleep(2500)
    await take('relock-light', { expect: ['Enter your PIN'] })
  })
}

// ---- The walk -----------------------------------------------------------------------------------------------------
async function stage(name, run) {
  log('----', name)
  try {
    await run()
  } catch (err) {
    note(`${name} stopped: ${err.message}`)
    save()
  }
}

log(`API ${api}, ${JSON.stringify(screen)}, ${owed.length} rows owed`)
wake()
allow()
save()
await sleep(15_000)

await stage('buttons, phone light', async () => {
  await setNav('buttons')
  await setPhone('light')
  await openControl()
  await dismissDialogs()
  await tryHost()
  await take('buttons-phone-light-control')
})
await stage('cold start and first page, app light', async () => {
  writeTheme('light')
  await takeSplash()
  await openWelcome()
  await take('buttons-phone-light-app-light', { expect: WELCOME })
})
await stage('first page, app dark', async () => {
  writeTheme('dark')
  await openWelcome()
  await take('buttons-phone-light-app-dark', { expect: WELCOME })
})
await stage('the phone turned under an app that follows it', async () => {
  // On a version where only the later ways turn the phone, the way is found here, before the app is open.
  await setPhone('dark')
  await setPhone('light')
  writeTheme('system')
  await openWelcome()
  await setPhone('dark', { live: true })
  await sleep(3000)
  await take('buttons-follow-turned-dark', { expect: WELCOME })
  await setPhone('light', { live: true })
  await sleep(3000)
  await take('buttons-follow-turned-light', { expect: WELCOME })
})
await stage('buttons, phone dark', async () => {
  await setPhone('dark')
  await openControl()
  await take('buttons-phone-dark-control')
  writeTheme('light')
  await openWelcome()
  await take('buttons-phone-dark-app-light', { expect: WELCOME })
})
await stage('back to a light phone', () => setPhone('light'))
if (owed.some(r => r.nav === 'gestures')) {
  await stage('gestures', async () => {
    await setNav('gestures')
    await openControl()
    await take('gestures-phone-light-control')
    writeTheme('light')
    await openWelcome()
    await take('gestures-phone-light-app-light', { expect: WELCOME })
  })
  await stage('back to buttons', () => setNav('buttons'))
}
if (owed.some(r => r.wallet)) {
  await stage('wallet', walkWallet)
}

const all = save()
const count = status => all.filter(r => r.status === status).length
log(`${all.length} rows owed, ${count('OK')} read, ${count('INVALID')} invalid, ${count('MISSING')} missing`)
process.exitCode = count('OK') === all.length ? 0 : 1
