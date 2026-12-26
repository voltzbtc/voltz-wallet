// Walks one job's Android configurations on the emulator adb is connected to: sets the window size, the
// density and the text size, opens each screen by its address and photographs it once its words are up.
//
//   node layout-walk/android/run.mjs <job> <out folder>
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { configsFor, metricsIn, screensFor } from '../tools/plan.mjs'

const [job, folder] = process.argv.slice(2)
const out = resolve(folder)
const PACKAGE = 'app.usevoltz'

const adb = (...args) => {
  const done = spawnSync('adb', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 })
  return `${done.stdout ?? ''}${done.stderr ?? ''}`
}
const shell = (...args) => adb('shell', ...args)
const sleep = ms => new Promise(done => setTimeout(done, ms))

const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }
const plain = text =>
  text.replace(/&(?:amp|lt|gt|quot|apos);/g, e => NAMED[e]).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))

/** The nodes on screen with words, or null when the tree could not be read. */
function tree() {
  const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
  if (!xml.includes('<hierarchy')) {
    return null
  }
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
    const attr = name => plain(new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '')
    const [x1, y1, x2, y2] = (/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attr('bounds')) ?? []).slice(1).map(Number)
    return { pkg: attr('package'), texts: [attr('text'), attr('content-desc')], box: [x1, y1, x2, y2] }
  })
}
const holds = text => node => node.texts.some(t => t.includes(text))
const isExactly = text => node => node.texts.includes(text)

async function waitFor(text, seconds) {
  const until = Date.now() + seconds * 1000
  do {
    if (tree()?.some(holds(text))) {
      return true
    }
    await sleep(300)
  } while (Date.now() < until)
  return false
}

function swipe([width, height]) {
  const x = Math.round(width / 2)
  shell('input', 'swipe', x, Math.round(height * 0.72), x, Math.round(height * 0.3), 300)
}

async function tap(text, size) {
  if (!(await waitFor(text, 20))) {
    return false
  }
  for (let turn = 0; turn < 6; turn++) {
    const nodes = tree() ?? []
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

function launch(name) {
  shell('am', 'force-stop', PACKAGE)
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

async function shoot(screen, dir, size) {
  const began = Date.now()
  const problems = []
  launch(screen.name)
  for (const step of screen.steps) {
    if (step.waitFor && !(await waitFor(step.waitFor, 25))) {
      problems.push(`waited for "${step.waitFor}" and it never came`)
    }
    if (step.tap && !(await tap(step.tap, size))) {
      problems.push(`nothing to tap named "${step.tap}"`)
    }
    for (let i = 0; step.scroll && i < (step.times ?? 1); i++) {
      swipe(size)
      await sleep(500)
    }
  }
  for (const text of screen.expect) {
    if (!(await waitFor(text, problems.length ? 3 : 25))) {
      problems.push(`no "${text}" on screen`)
    }
  }
  await sleep(700)
  const nodes = tree() ?? []
  const failed = nodes.find(holds('WALK FAILED'))
  if (failed) {
    problems.push(failed.texts.join(' ').trim().slice(0, 300))
  }
  if (nodes.length && !nodes.some(node => node.pkg === PACKAGE)) {
    problems.push(`the app is not in front (${nodes[0].pkg} is)`)
  }
  const shot = { name: screen.name, status: 'missing', notes: problems, remarks: [] }
  try {
    shot.image = photograph(join(dir, `${screen.name}.png`))
    shot.file = `${screen.name}.png`
    shot.status = problems.length ? 'failed' : 'ok'
  } catch (err) {
    problems.push(err.message)
  }
  shot.seconds = Math.round((Date.now() - began) / 100) / 10
  return shot
}

async function walk(config) {
  const dir = join(out, config.name)
  mkdirSync(dir, { recursive: true })
  const size = config.dp.map(dp => Math.round((dp * config.density) / 160))
  shell('wm', 'size', size.join('x'))
  shell('wm', 'density', config.density)
  shell('settings', 'put', 'system', 'font_scale', config.fontScale ?? 1)
  await sleep(4000)
  launch('metrics')
  const report = {
    name: config.name, platform: 'android', device: 'emulator', runtime: `API ${shell('getprop', 'ro.build.version.sdk').trim()}`,
    dp: config.dp, density: config.density, fontScale: config.fontScale ?? 1, metrics: null, notes: [], shots: [],
  }
  if (await waitFor('WALK-METRICS', 60)) {
    report.metrics = metricsIn(tree()?.flatMap(node => node.texts).find(t => t.includes('WALK-METRICS')))
  }
  if (!report.metrics) {
    report.notes.push('the metrics page never came up')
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
    const allFailed = report.shots.length >= 5 && report.shots.every(s => s.status !== 'ok')
    return allFailed ? 'not tried, the first five screens all failed' : null
  }
  for (const screen of screensFor('android', config)) {
    const why = reasonToStop()
    report.shots.push(
      why ? { name: screen.name, status: 'missing', notes: [why], remarks: [], seconds: 0 } : await shoot(screen, dir, size),
    )
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1))
  }
  const count = status => report.shots.filter(s => s.status === status).length
  const { window, insets } = report.metrics ?? {}
  console.log(`${config.name}: ${count('ok')} ok, ${count('failed')} failed, ${count('missing')} missing; window ${JSON.stringify(window)} insets ${JSON.stringify(insets)}`)
}

shell('settings', 'put', 'global', 'hidden_api_policy', 1)
shell('settings', 'put', 'system', 'accelerometer_rotation', 0)
shell('settings', 'put', 'system', 'user_rotation', 0)
for (const permission of ['CAMERA', 'POST_NOTIFICATIONS']) {
  shell('pm', 'grant', PACKAGE, `android.permission.${permission}`)
}
for (const config of configsFor('android', job)) {
  try {
    await walk(config)
  } catch (err) {
    console.log(`${config.name}: ${err.message}`)
  }
}
shell('wm', 'size', 'reset')
shell('wm', 'density', 'reset')
