// Reads what the system's navigation bar looks like under the app, in every pairing of the phone's mode, the
// app's own theme and the kind of navigation. It starts the real app at its first screen and changes nothing in it.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const out = process.argv[2]
mkdirSync(out, { recursive: true })
const PACKAGE = 'app.usevoltz'
const adb = (...args) => {
  try {
    return execFileSync('adb', args, { maxBuffer: 1 << 27, timeout: 60_000 }).toString()
  } catch (err) {
    return `ADB FAILED ${err.message}`
  }
}
const shell = (...args) => adb('shell', ...args)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function photo(name) {
  const png = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 27, timeout: 60_000 })
  writeFileSync(join(out, `${name}.png`), png)
  const { width, height, data } = PNG.sync.read(png)
  const light = (x, y) => {
    const at = (y * width + x) * 4
    return Math.round((data[at] + data[at + 1] + data[at + 2]) / 3)
  }
  // The strip of the bar, less its two edges, and a point of the page's own ground above it.
  const strip = []
  for (let y = height - Math.round(height * 0.035); y < height - 4; y += 2) {
    for (let x = 8; x < width - 8; x += 2) {
      strip.push(light(x, y))
    }
  }
  const sorted = [...strip].sort((a, b) => a - b)
  return { darkest: sorted[0], middle: sorted[sorted.length >> 1], lightest: sorted.at(-1), ground: light(6, height >> 1) }
}

const drawn = () => {
  shell('uiautomator', 'dump', '/sdcard/w.xml')
  const xml = shell('cat', '/sdcard/w.xml')
  return xml.includes(`package="${PACKAGE}"`) && /text="[^"]{3,}"/.test(xml.split(PACKAGE).join('')) ? xml : null
}
async function rest() {
  for (let i = 0; i < 40; i++) {
    if (drawn()) {
      break
    }
    await sleep(1500)
  }
  await sleep(4000)
}
const windowOf = () => {
  const all = shell('dumpsys', 'window', 'windows')
  const at = all.indexOf(`${PACKAGE}/${PACKAGE}.MainActivity`)
  const block = all.slice(at, at + 6000)
  return {
    attributes: (block.match(/(apr|sysui|vsysui|pfl)=[^\n]*/g) ?? []).map(s => s.trim()).slice(0, 6),
    bar: shell('dumpsys', 'window', 'displays').match(/mLastAppearance[^\n]*|mNavigationBar[^\n]*|mNavBar[^\n]*/g)?.slice(0, 6),
  }
}

// What the system's own bar decided about its buttons, from the services that draw it.
const decided = () =>
  (shell('dumpsys', 'activity', 'service', 'com.android.systemui').match(/[^\n]*(LightNavigationBar|NavigationLight|mDarkIntensity|darkIntensity|mNavbarColorManagedByIme|mTaskbar|isTaskbar)[^\n]*/g) ?? [])
    .map(s => s.trim())
    .slice(0, 14)

const rows = []
async function read(name, facts) {
  const row = { name, ...facts, ...photo(name), ...windowOf(), decided: decided(), night: shell('cmd', 'uimode', 'night').trim(), config: shell('dumpsys', 'activity', PACKAGE).match(/mLastReportedConfiguration[^\n]*|uiMode[^\n]*/)?.[0] }
  rows.push(row)
  writeFileSync(join(out, 'rows.json'), JSON.stringify(rows, null, 1))
  const { attributes, bar, config, decided: told, ...plain } = row
  console.log(JSON.stringify(plain))
  console.log('   ', attributes.join(' | '))
}

const api = shell('getprop', 'ro.build.version.sdk').trim()
const BARS = { buttons: 'com.android.internal.systemui.navbar.threebutton', gestures: 'com.android.internal.systemui.navbar.gestural' }
for (const nav of ['buttons', 'gestures']) {
  shell('cmd', 'overlay', 'enable-exclusive', '--category', BARS[nav])
  await sleep(4000)
  for (const phone of ['light', 'dark']) {
    shell('cmd', 'uimode', 'night', phone === 'dark' ? 'yes' : 'no')
    await sleep(2000)
    // The control: a screen of the system's own, which follows the phone's mode, in the same bar.
    shell('am', 'force-stop', 'com.android.settings')
    shell('am', 'start', '-W', '-a', 'android.settings.SETTINGS')
    await sleep(8000)
    await read(`api${api}-${nav}-phone-${phone}-control-settings`, { nav, phone, theme: 'control' })
    for (const theme of ['light', 'dark', 'system']) {
      shell('am', 'force-stop', PACKAGE)
      shell('run-as', PACKAGE, 'sh', '-c', `'mkdir -p files && echo "{\\"appearance\\":\\"${theme}\\"}" > files/settings.json'`)
      shell('am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`)
      await rest()
      await read(`api${api}-${nav}-phone-${phone}-app-${theme}`, { nav, phone, theme })
      // The way back from another app, where the window is drawn again.
      if (theme === 'light') {
        shell('input', 'keyevent', 'KEYCODE_HOME')
        await sleep(2500)
        shell('am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`)
        await sleep(5000)
        await read(`api${api}-${nav}-phone-${phone}-app-${theme}-return`, { nav, phone, theme, after: 'return' })
      }
      // The phone's own mode turned while the app is in front.
      if (theme === 'system') {
        shell('cmd', 'uimode', 'night', phone === 'dark' ? 'no' : 'yes')
        await sleep(5000)
        await read(`api${api}-${nav}-phone-${phone}-app-${theme}-turned`, { nav, phone, theme, after: 'turned' })
        shell('cmd', 'uimode', 'night', phone === 'dark' ? 'yes' : 'no')
        await sleep(2000)
      }
    }
  }
}
console.log(`${rows.length} rows`)
process.exitCode = rows.length === 24 ? 0 : 1
