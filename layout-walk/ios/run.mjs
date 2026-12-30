// Walks one job's iOS configurations: patches the prebuilt app, installs it and hands each
// configuration to the UI test. Only photos and reports land in the output folder; Xcode's result bundle
// stays in the work folder and is never uploaded.
//
//   node layout-walk/ios/run.mjs <job> <app.app> <bundle folder> <work folder> <out folder>
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { WALK, configs, configsFor, metricsIn, screensFor, shortfall } from '../tools/plan.mjs'

const [job, ...paths] = process.argv.slice(2)
const [app, bundle, work, out] = paths.map(p => resolve(p))
const BUNDLE_ID = 'app.usevoltz'
// Minutes on top of the screens' own. The first launch after an install and a stalled one take two to three each.
const LAUNCH_SLACK = 4
const FOUR = ['Portrait', 'PortraitUpsideDown', 'LandscapeLeft', 'LandscapeRight'].map(o => `UIInterfaceOrientation${o}`)

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 })
const attempt = (cmd, args) => {
  const done = spawnSync(cmd, args, { encoding: 'utf8' })
  if (done.status !== 0) {
    console.log(`(not fatal) ${cmd} ${args.join(' ')}: ${(done.stderr || done.stdout || '').trim().slice(0, 300)}`)
  }
}

function patched(kind, variant) {
  const copy = join(work, `${variant}-${kind}.app`)
  if (existsSync(copy)) {
    return copy
  }
  cpSync(app, copy, { recursive: true, verbatimSymlinks: true })
  cpSync(join(bundle, variant, 'ios/main.jsbundle'), join(copy, 'main.jsbundle'))
  cpSync(join(bundle, variant, 'ios/assets'), join(copy, 'assets'), { recursive: true })
  const plist = join(copy, 'Info.plist')
  const set = (key, value) => run('plutil', ['-replace', key, '-json', JSON.stringify(value), plist])
  if (kind === 'rotates') {
    set('UISupportedInterfaceOrientations', FOUR.filter(o => !o.endsWith('UpsideDown')))
  }
  if (kind === 'ipad') {
    set('UIDeviceFamily', [1, 2])
    set('UISupportedInterfaceOrientations~ipad', FOUR)
  }
  run('codesign', ['-f', '-s', '-', '--preserve-metadata=entitlements,identifier,flags', copy])
  return copy
}

// The first listed device the newest runtime can hold, made when no simulator of it exists yet.
function simulatorFor(names) {
  const listed = JSON.parse(run('xcrun', ['simctl', 'list', '-j']))
  const byVersion = (a, b) => b.version.localeCompare(a.version, 'en', { numeric: true })
  const runtimes = listed.runtimes.filter(r => r.isAvailable && r.platform === 'iOS').sort(byVersion)
  for (const name of names) {
    for (const runtime of runtimes) {
      const type = runtime.supportedDeviceTypes.find(t => t.name === name)
      if (type) {
        const udid = run('xcrun', ['simctl', 'create', `walk ${name}`, type.identifier, runtime.identifier]).trim()
        return { udid, name, runtime: runtime.name, version: runtime.version, holds: null }
      }
    }
  }
  throw new Error(`no runtime offers any of ${names.join(', ')}`)
}

function boot({ udid }) {
  run('xcrun', ['simctl', 'boot', udid])
  run('xcrun', ['simctl', 'bootstatus', udid, '-b'])
  // The first keyboard of a new simulator covers itself with a tip, and the status bar moves with time.
  attempt('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'DidShowContinuousPathIntroduction', '-bool', 'true'])
  attempt('xcrun', ['simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100'])
}

function buildTest() {
  const derived = join(work, 'derived')
  const log = join(work, 'build-for-testing.log')
  const done = spawnSync('xcodebuild', [
    'build-for-testing', '-quiet', '-project', join(WALK, 'ios/LayoutWalk.xcodeproj'), '-scheme', 'LayoutWalk',
    '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derived, 'COMPILER_INDEX_STORE_ENABLE=NO',
  ], { encoding: 'utf8', maxBuffer: 1 << 28 })
  writeFileSync(log, done.stdout + done.stderr)
  if (done.status !== 0) {
    console.log((done.stdout + done.stderr).slice(-6000))
    throw new Error('the UI test did not build')
  }
  const products = join(derived, 'Build/Products')
  return join(products, readdirSync(products).find(f => f.endsWith('.xctestrun')))
}

const isBefore = (version, least) => version.localeCompare(least, 'en', { numeric: true }) < 0

/** Writes a configuration down as not photographed, with the reason. */
function refuse(config, device, why) {
  const folder = join(out, config.name)
  mkdirSync(folder, { recursive: true })
  const report = {
    name: config.name, platform: 'ios', device: device?.name, runtime: device?.runtime, app: config.app, orientation: config.orientation,
    hinge: config.hinge, metrics: null, notes: [why],
    shots: screensFor('ios', config).map(({ name }) => ({ name, status: 'missing', notes: [why], remarks: [], seconds: 0 })),
  }
  writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 1))
  console.log(`${config.name}: not photographed, ${why}`)
  return report
}

function walk(config, device, testrun) {
  if (config.hinge > 0 && isBefore(device.version, configs.hingeNeeds)) {
    return refuse(config, device, `the hinge moves from iOS ${configs.hingeNeeds} on and this runner has ${device.runtime}`)
  }
  const folder = join(out, config.name)
  mkdirSync(folder, { recursive: true })
  const screens = screensFor('ios', config)
  // The system's own name for a text size, as `simctl ui content_size` takes it.
  run('xcrun', ['simctl', 'ui', device.udid, 'content_size', config.textSize ?? 'large'])
  const plan = join(work, `${config.name}.json`)
  writeFileSync(plan, JSON.stringify({
    name: config.name, hinge: config.hinge, orientation: config.orientation, screens,
    turns: config.app !== 'shipped' || config.orientation === 'portrait', minutes: Math.max(5, screens.length * 0.4) + LAUNCH_SLACK,
  }))
  // The same build stays installed between two configurations.
  const wants = `${config.variant} ${config.app}`
  if (device.holds !== wants) {
    attempt('xcrun', ['simctl', 'uninstall', device.udid, BUNDLE_ID])
    run('xcrun', ['simctl', 'install', device.udid, patched(config.app, config.variant)])
    attempt('xcrun', ['simctl', 'privacy', device.udid, 'grant', 'all', BUNDLE_ID])
    device.holds = wants
  }
  const results = join(work, `${config.name}.xcresult`)
  const done = spawnSync('xcodebuild', [
    'test-without-building', '-xctestrun', testrun, '-destination', `platform=iOS Simulator,id=${device.udid}`,
    '-resultBundlePath', results, '-parallel-testing-enabled', 'NO', '-collect-test-diagnostics', 'never',
  ], {
    encoding: 'utf8', maxBuffer: 1 << 28, timeout: (screens.length * 0.4 + 12 + LAUNCH_SLACK) * 60_000,
    env: { ...process.env, TEST_RUNNER_WALK_PLAN: plan, TEST_RUNNER_WALK_OUT: folder },
  })
  rmSync(results, { recursive: true, force: true })
  const file = join(folder, 'report.json')
  const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { name: config.name, notes: [], shots: [] }
  // Where a run's time goes, from Xcode's own timed log of the first screens.
  if (process.env.WALK_TRACE) {
    console.log(`${done.stdout}`.split('\n').filter(line => /^\s*t =/.test(line)).slice(0, 160).join('\n'))
  }
  if (!existsSync(file) || done.status !== 0) {
    const tail = `${done.stdout}${done.stderr}`.slice(-4000)
    console.log(tail)
    report.notes.push(`xcodebuild ended with ${done.status ?? done.signal}`)
  }
  report.metrics = metricsIn(report.metrics)
  writeFileSync(file, JSON.stringify({
    ...report, platform: 'ios', device: device.name, runtime: device.runtime, app: config.app, orientation: config.orientation,
    hinge: config.hinge,
  }, null, 1))
  const count = status => report.shots.filter(s => s.status === status).length
  const { window, insets } = report.metrics ?? {}
  console.log(`${config.name}: ${count('ok')} ok, ${count('failed')} failed, ${count('missing')} missing; window ${JSON.stringify(window)} insets ${JSON.stringify(insets)}`)
  report.notes.forEach(note => console.log(`  ${note}`))
  return report
}

mkdirSync(work, { recursive: true })
mkdirSync(out, { recursive: true })
attempt('defaults', ['write', 'com.apple.iphonesimulator', 'ConnectHardwareKeyboard', '-bool', 'false'])
const wanted = configsFor('ios', job)
const testrun = wanted.length ? buildTest() : null
const reports = []
for (const key of new Set(wanted.map(c => c.device))) {
  let device
  const mine = wanted.filter(c => c.device === key)
  try {
    device = simulatorFor(configs.devices[key])
    console.log(`${key}: ${device.name} on ${device.runtime}`)
    boot(device)
  } catch (err) {
    reports.push(...mine.map(config => refuse(config, device, `the simulator never started: ${err.message}`.slice(0, 400))))
    continue
  }
  for (const config of mine) {
    try {
      reports.push(walk(config, device, testrun))
    } catch (err) {
      reports.push(refuse(config, device, `the walk stopped: ${err.message}`.slice(0, 400)))
    }
  }
  attempt('xcrun', ['simctl', 'delete', device.udid])
}
process.exitCode = shortfall('ios', wanted, reports) ? 1 : 0
