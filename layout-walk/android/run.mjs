// Walks one job's Android configurations on the emulator adb is connected to: sets the window size, the
// density and the text size, opens each screen by its address and photographs it once its words are up.
//
//   node layout-walk/android/run.mjs <job> <out folder> <folder with one apk per variant>
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { configsFor, holds, metricsIn, nodesIn, screensFor, shortfall } from '../tools/plan.mjs'

const [job, folder, apks] = process.argv.slice(2)
const out = resolve(folder)
const PACKAGE = 'app.usevoltz'

const adb = (...args) => {
  // An install of a debug build is the longest of them.
  const done = spawnSync('adb', args, { encoding: 'utf8', timeout: args[0] === 'install' ? 300_000 : 60_000, maxBuffer: 1 << 26 })
  return `${done.stdout ?? ''}${done.stderr ?? ''}`
}
const shell = (...args) => adb('shell', ...args)
const sleep = ms => new Promise(done => setTimeout(done, ms))

const DUMP = '/data/local/tmp/walk.xml'
let unread = null

/** The nodes on screen with words, or null when the tree could not be read, with the reason kept. */
function tree() {
  // The dump goes to a file, which keeps what uiautomator says apart from the tree. The old file is removed
  // first, or a dump that fails would be read as the screen before.
  const said = shell(`rm -f ${DUMP}; uiautomator dump ${DUMP} 2>&1`)
  const nodes = nodesIn(adb('exec-out', 'cat', DUMP))
  unread = nodes ? null : said.trim().slice(0, 300) || 'uiautomator said nothing'
  return nodes
}
const isExactly = text => node => node.texts.some(t => t.toLowerCase() === text.toLowerCase())

async function waitFor(text, seconds, says = holds) {
  const until = Date.now() + seconds * 1000
  do {
    if (tree()?.some(says(text))) {
      return true
    }
    await sleep(300)
  } while (Date.now() < until)
  return false
}

// `from` and `to` are parts of the height. A sheet that scrolls between held rows needs its own, since a
// drag that starts on a key scrolls nothing.
function swipe([width, height], from = 0.72, to = 0.3) {
  const x = Math.round(width / 2)
  shell('input', 'swipe', x, Math.round(height * from), x, Math.round(height * to), 300)
}

// For words a low window leaves in a scroll, which can be one line tall: each scroll in turn is dragged inside
// its own box, down a little, up to its start and then to its end, until the words stand where a finger lands.
const SEEK = [...Array(3).fill([0.88, 0.4]), ...Array(10).fill([0.4, 0.88]), ...Array(16).fill([0.88, 0.4])]
async function seek(text, [width, floor]) {
  await waitFor(text, 6)
  const reach = () => {
    const found = (tree() ?? []).filter(isExactly(text)).find(({ enabled, box: [x1, y1, x2, y2] }) =>
      enabled && x2 - x1 > 4 && y2 - y1 > 20 && x1 < width && (y1 + y2) / 2 < floor - 8)
    if (found) {
      const [x1, y1, x2, y2] = found.box
      shell('input', 'tap', Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2))
    }
    return Boolean(found)
  }
  if (reach()) {
    await sleep(900)
    return true
  }
  const scrolls = (tree() ?? []).filter(node => node.scrolls && node.box[3] - node.box[1] > 40).map(node => node.box)
  for (const [x1, y1, x2, y2] of scrolls) {
    const x = Math.round((x1 + x2) / 2)
    const at = part => Math.round(y1 + (Math.min(y2, floor) - y1) * part)
    for (const [from, to] of SEEK) {
      shell('input', 'swipe', x, at(from), x, at(to), 400)
      await sleep(700)
      if (reach()) {
        await sleep(900)
        return true
      }
    }
  }
  return false
}

async function tap(text, size) {
  if (!(await waitFor(text, 20))) {
    return false
  }
  for (let turn = 0, waits = 0; turn < 6; turn++) {
    const nodes = tree() ?? []
    // Drawn disabled until the reads behind it answer, and a tap by then is lost.
    if (nodes.filter(isExactly(text)).some(node => !node.enabled) && waits++ < 10) {
      turn -= 1
      await sleep(300)
      continue
    }
    const reachable = node => {
      const [x1, y1, x2, y2] = node.box
      return x2 - x1 > 4 && y2 - y1 > 4 && (x1 + x2) / 2 < size[0] && (y1 + y2) / 2 < size[1] - 8
    }
    const found = nodes.filter(isExactly(text)).find(reachable) ?? nodes.filter(holds(text)).find(reachable)
    if (found) {
      const [x1, y1, x2, y2] = found.box
      shell('input', 'tap', Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2))
      await sleep(900)
      return true
    }
    swipe(size)
    await sleep(500)
  }
  return false
}

// Moves the page until the whole line of those words is in sight. What is out of the window is not in the tree, and
// what is cut by its edge has the box of the part that shows.
const LINE = 40
async function bring(text, size) {
  for (let turn = 0; turn < 10; turn++) {
    if (tree()?.some(node => isExactly(text)(node) && node.box[3] - node.box[1] >= LINE)) {
      return true
    }
    swipe(size, 0.6, 0.4)
    await sleep(700)
  }
  return false
}

// What Android says of an app that is no longer in front: how its last process ended, and the crash log since
// the launch.
function whyGone(path) {
  const exits = shell('dumpsys', 'activity', 'exit-info', PACKAGE).split('ApplicationExitInfo #')
  const crash = adb('logcat', '-d', '-b', 'crash')
  writeFileSync(path, [exits[1] ?? 'no exit recorded', crash, adb('logcat', '-d', '-t', '2000')].join('\n----\n'))
  console.log(crash.split('\n').slice(0, 60).join('\n'))
  const of = field => exits[1]?.match(new RegExp(`${field}=(.*?)(?= [a-zA-Z]+=|$)`, 'm'))?.[1]?.trim()
  return `its last process ended by ${of('reason') ?? 'nothing recorded'}, ${of('description') ?? 'no description'}`
}

function launch(name) {
  shell('am', 'force-stop', PACKAGE)
  adb('logcat', '-c', '-b', 'all')
  shell('am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-n', `${PACKAGE}/.MainActivity`, '-d', `walk://${name}`)
}

function photograph(path) {
  const png = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26, timeout: 60_000 })
  if (png.subarray(1, 4).toString() !== 'PNG') {
    throw new Error('screencap gave no picture')
  }
  writeFileSync(path, png)
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

async function shoot(screen, dir, size, config) {
  const began = Date.now()
  const problems = []
  launch(screen.name)
  for (const step of screen.steps) {
    if (step.fontScale) {
      shell('settings', 'put', 'system', 'font_scale', step.fontScale)
      await sleep(2000)
    }
    if (step.waitFor && !(await waitFor(step.waitFor, 25, step.exact ? isExactly : holds))) {
      problems.push(`waited for "${step.waitFor}" and it never came`)
    }
    if (step.tap && !(await (step.seek ? seek : tap)(step.tap, size))) {
      problems.push(`nothing to tap named "${step.tap}"`)
    }
    if (step.bring && !(await bring(step.bring, size))) {
      problems.push(`"${step.bring}" never came into sight`)
    }
    for (let i = 0; step.scroll && i < (step.times ?? 1); i++) {
      swipe(size, step.from, step.to)
      await sleep(500)
    }
  }
  if (screen.moving) {
    await sleep(8000)
  }
  for (const text of screen.moving ? [] : screen.expect) {
    if (!(await waitFor(text, problems.length ? 3 : 25))) {
      problems.push(`no "${text}" on screen`)
    }
  }
  for (const text of screen.exactly) {
    if (!(await waitFor(text, problems.length ? 3 : 25, isExactly))) {
      problems.push(`nothing on screen says exactly "${text}"`)
    }
  }
  await sleep(700)
  const nodes = (screen.moving ? null : tree()) ?? []
  for (const text of screen.absent.filter(text => nodes.some(holds(text)))) {
    problems.push(`"${text}" is on screen and should not be`)
  }
  const remarks = []
  if (screen.moving) {
    const front = shell('dumpsys', 'activity', 'activities').match(/topResumedActivity=.*? ([\w.]+)\//)?.[1]
    remarks.push('a screen that never rests, photographed without reading its words')
    if (front !== PACKAGE) {
      problems.push(`the app is not in front (${front} is), ${whyGone(join(dir, `${screen.name}.log`))}`)
    }
  } else if (!nodes.length) {
    problems.push(`the screen could not be read: ${unread}`)
  }
  const failed = nodes.find(holds('WALK FAILED'))
  if (failed) {
    problems.push(failed.texts.join(' ').trim().slice(0, 300))
  }
  if (nodes.length && !nodes.some(node => node.pkg === PACKAGE)) {
    problems.push(`the app is not in front (${nodes[0].pkg} is), ${whyGone(join(dir, `${screen.name}.log`))}`)
  }
  const shot = { name: screen.name, status: 'missing', notes: problems, remarks }
  try {
    shot.image = photograph(join(dir, `${screen.name}.png`))
    shot.file = `${screen.name}.png`
    shot.status = problems.length ? 'failed' : 'ok'
  } catch (err) {
    problems.push(err.message)
  }
  if (screen.steps.some(step => step.fontScale)) {
    shell('settings', 'put', 'system', 'font_scale', config.fontScale ?? 1)
    await sleep(2000)
  }
  shot.seconds = Math.round((Date.now() - began) / 100) / 10
  return shot
}

// Which variant's app is installed. The two differ in their JavaScript alone, so one goes over the other.
let installed = null
function install(variant) {
  if (installed === variant) {
    return
  }
  const said = adb('install', '-r', join(resolve(apks), `${variant}.apk`))
  if (!said.includes('Success')) {
    throw new Error(`the app of ${variant} did not install: ${said.trim().slice(0, 300)}`)
  }
  for (const permission of ['CAMERA', 'POST_NOTIFICATIONS']) {
    shell('pm', 'grant', PACKAGE, `android.permission.${permission}`)
  }
  installed = variant
}

async function walk(config) {
  const dir = join(out, config.name)
  mkdirSync(dir, { recursive: true })
  install(config.variant)
  const size = config.dp.map(dp => Math.round((dp * config.density) / 160))
  shell('wm', 'size', size.join('x'))
  shell('settings', 'put', 'system', 'user_rotation', config.rotate ?? 0)
  // What a photo and a tap are measured in, which the turned screen has the other way round.
  const seen = config.rotate ? [size[1], size[0]] : [...size]
  shell('wm', 'density', config.density)
  if (config.buttons) {
    shell('cmd', 'overlay', 'enable-exclusive', '--category', 'com.android.internal.systemui.navbar.threebutton')
  }
  shell('settings', 'put', 'system', 'font_scale', config.fontScale ?? 1)
  await sleep(4000)
  launch('metrics')
  const report = {
    name: config.name, platform: 'android', device: 'emulator', runtime: `API ${shell('getprop', 'ro.build.version.sdk').trim()}`,
    dp: config.dp, density: config.density, fontScale: config.fontScale ?? 1, metrics: null, notes: [], shots: [],
  }
  // An older system can bring its launcher back over the first app it is asked for after it starts.
  let drew = await waitFor('WALK-METRICS', 60)
  if (!drew) {
    report.notes.push(`the first launch drew nothing, ${whyGone(join(dir, 'metrics.log'))}`)
    launch('metrics')
    drew = await waitFor('WALK-METRICS', 60)
  }
  if (drew) {
    report.metrics = metricsIn(tree()?.flatMap(node => node.texts).find(t => t.includes('WALK-METRICS')))
    // A tap on what the system's bar covers goes to the bar.
    seen[1] -= Math.round(((report.metrics?.insets.bottom ?? 0) * config.density) / 160)
  }
  if (!report.metrics) {
    const nodes = tree()
    writeFileSync(join(dir, 'metrics.xml'), adb('exec-out', 'cat', DUMP))
    const worded = nodes?.filter(node => node.texts.some(t => t.trim())).length
    report.notes.push(`the metrics page was never read: ${nodes ? `${nodes.length} nodes on screen, ${worded} with words` : unread}`)
  }
  try {
    photograph(join(dir, 'metrics.png'))
  } catch (err) {
    report.notes.push(err.message)
  }
  // A configuration that shows nothing would hold the runner through every timeout, so it ends early and
  // the rest of its screens are listed as missing.
  const reasonToStop = () => {
    if (!report.metrics) {
      return 'not tried, the app never drew its first page'
    }
    // The bar of the three buttons is 48 high and the one for gestures 24 or less.
    if (config.buttons && report.metrics.insets.bottom < 40) {
      return `not tried, the three buttons are not up, the bar is ${report.metrics.insets.bottom} high`
    }
    const allFailed = report.shots.length >= 5 && report.shots.every(s => s.status !== 'ok')
    return allFailed ? 'not tried, the first five screens all failed' : null
  }
  for (const screen of screensFor('android', config)) {
    const why = reasonToStop()
    report.shots.push(
      why ? { name: screen.name, status: 'missing', notes: [why], remarks: [], seconds: 0 } : await shoot(screen, dir, seen, config),
    )
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1))
  }
  // Written here too, for a configuration with no screen to walk.
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1))
  const count = status => report.shots.filter(s => s.status === status).length
  const { window, insets } = report.metrics ?? {}
  console.log(`${config.name}: ${count('ok')} ok, ${count('failed')} failed, ${count('missing')} missing; window ${JSON.stringify(window)} insets ${JSON.stringify(insets)}`)
  report.notes.forEach(note => console.log(`  ${note}`))
  return report
}

shell('settings', 'put', 'global', 'hidden_api_policy', 1)
shell('settings', 'put', 'system', 'accelerometer_rotation', 0)
shell('settings', 'put', 'system', 'user_rotation', 0)
const wanted = configsFor('android', job)
const reports = []
for (const config of wanted) {
  try {
    reports.push(await walk(config))
  } catch (err) {
    console.log(`${config.name}: ${err.message}`)
  }
}
shell('wm', 'size', 'reset')
shell('wm', 'density', 'reset')
process.exitCode = shortfall('android', wanted, reports) ? 1 : 0
