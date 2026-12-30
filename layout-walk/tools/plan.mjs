// Turns screens.json and configs.json into what a driver needs: the screens of one configuration with every
// string resolved to the words the app draws, read from the app's own locale, English unless the screen says.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WALK = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const locales = {}
const localeOf = lang => (locales[lang] ??= read(join(WALK, `../src/i18n/locales/${lang}.json`)))
export const { screens, leftOut } = read(join(WALK, 'screens.json'))
export const configs = read(join(WALK, 'configs.json'))

// XCUITest refuses some queries by text above 128 characters, and the start of a sentence names it.
const LONGEST = 90

// A value, with the unit a no-break space joins to it. An unseen mark closes the two on screen, so words that opened
// with the unit would not be found there.
const VALUE = /\{\{[^}]*\}\}(?:\u00a0(?:sats?|BTC))?/

// A string with a value in it is looked for by its longest fixed part.
export function words(marker, lang = 'en-US') {
  if (marker.text !== undefined) {
    return marker.text
  }
  const text = marker.key.split('.').reduce((at, part) => at?.[part], localeOf(lang))
  if (typeof text !== 'string') {
    throw new Error(`no string ${marker.key} in ${lang}`)
  }
  return text.split(VALUE).map(part => part.trim()).sort((a, b) => b.length - a.length)[0].slice(0, LONGEST)
}

// No photo may show recovery words, so no entry opens a route that draws them or taps the way to one.
const WORDS_ROUTES = ['RecoveryPhrase', 'AddWallet']
const WORDS_TAPS = /^(welcome\.create|settings\.recoveryPhrase|backup|addWallet|passkey|wordsGuard|securityWait)/
for (const screen of screens) {
  const taps = (screen.steps ?? []).flatMap(step => step.tap?.key ?? [])
  if (WORDS_ROUTES.includes(screen.open?.route) || taps.some(key => WORDS_TAPS.test(key))) {
    throw new Error(`${screen.name} leads to a screen with recovery words`)
  }
}

// A configuration takes the core list unless it says `all` or names its own.
export function screensFor(platform, config) {
  const own = config.screens === 'all' ? null : config.screens ?? configs.core
  const wanted = [own, configs.only.screens].filter(list => list?.length)
  return screens
    .filter(screen => (screen.platforms ?? [platform]).includes(platform))
    .filter(screen => wanted.every(list => list.includes(screen.name)))
    .map(screen => ({
      name: screen.name,
      steps: (screen.steps ?? []).map(step => ({
        tap: step.tap && words(step.tap, screen.lang),
        bring: step.bring && words(step.bring, screen.lang),
        waitFor: step.await && words(step.await, screen.lang),
        seek: step.seek,
        exact: step.exact,
        scroll: step.scroll,
        times: step.times,
        fontScale: step.fontScale,
        from: step.from,
        to: step.to,
      })),
      expect: [...screen.expect, ...(config.low ? [] : screen.also ?? [])].map(marker => words(marker, screen.lang)),
      exactly: (screen.exactly ?? []).map(marker => words(marker, screen.lang)),
      absent: (screen.absent ?? []).map(marker => words(marker, screen.lang)),
      // uiautomator reads a screen only once it rests, and a running countdown never does.
      moving: platform === 'android' && screen.moving === true,
    }))
}

/** A photo's own name, which says its system, state, language, theme and what the window has of its own. */
export const photoName = (platform, config, screen) =>
  [platform === 'ios' ? 'iphone' : platform, screen.name, config.suffix, config.variant].filter(Boolean).join('-')

/**
 * The configurations of a job, each once per variant and named by both. On an iPhone one variant runs through all of
 * them before the next, since the first launch after an install takes minutes. On Android the two follow each other,
 * since what a configuration asks of the system, such as its three buttons, holds for the ones after it.
 */
export function configsFor(platform, job) {
  const only = configs.only.configs
  const wanted = configs[platform].filter(c => (!job || c.job === job) && (!only.length || only.includes(c.name)))
  const variants = Object.keys(configs.variants)
  const one = (c, variant) => ({ ...c, name: `${c.name}-${variant}`, of: c.name, variant })
  return platform === 'ios'
    ? variants.flatMap(variant => wanted.map(c => one(c, variant)))
    : wanted.flatMap(c => variants.map(variant => one(c, variant)))
}

/** What the page the walk reads first printed, or null when it never came up. */
export function metricsIn(text) {
  const at = text?.indexOf('WALK-METRICS ') ?? -1
  if (at < 0) {
    return null
  }
  try {
    return JSON.parse(text.slice(at + 'WALK-METRICS '.length))
  } catch {
    return null
  }
}

for (const name of [...configs.core, ...configs.only.screens, ...[...configs.ios, ...configs.android].flatMap(c => (Array.isArray(c.screens) ? c.screens : []))]) {
  if (!screens.some(screen => screen.name === name)) {
    throw new Error(`no screen named ${name} in screens.json`)
  }
}

const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }
const plain = text =>
  text.replace(/&(?:amp|lt|gt|quot|apos);/g, e => NAMED[e]).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))

/** The nodes of a uiautomator dump, or null when what came back is no dump. */
export function nodesIn(xml) {
  if (!xml.includes('<hierarchy')) {
    return null
  }
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
    // A value that holds double quotes, as the metrics page's JSON does, is written between single ones.
    const attr = name => {
      const found = new RegExp(` ${name}=(?:"([^"]*)"|'([^']*)')`).exec(node)
      return plain(found?.[1] ?? found?.[2] ?? '')
    }
    const [x1, y1, x2, y2] = (/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attr('bounds')) ?? []).slice(1).map(Number)
    return { pkg: attr('package'), enabled: attr('enabled') !== 'false', scrolls: attr('scrollable') === 'true', texts: [attr('text'), attr('content-desc')], box: [x1, y1, x2, y2] }
  })
}

// Section headings are drawn in capitals over the same words, so case never tells two screens apart.
export const holds = text => node => node.texts.some(t => t.toLowerCase().includes(text.toLowerCase()))

/** How many planned photos are missing or show the wrong screen, printed per configuration. */
export function shortfall(platform, wanted, reports) {
  let short = 0
  for (const config of wanted) {
    const planned = screensFor(platform, config).length
    const good = reports.find(r => r.name === config.name)?.shots.filter(s => s.status === 'ok').length ?? 0
    if (good < planned) {
      console.log(`::error::${config.name}: ${good} good photos of ${planned} planned`)
      short += planned - good
    }
  }
  return short
}

// Run on its own, it checks that every string resolves and lists what a run would take.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // With --jobs it prints the jobs a run needs, so one narrowed by `only` holds no machine for nothing.
  if (process.argv.includes('--jobs')) {
    for (const platform of ['ios', 'android']) {
      console.log(`${platform}=${JSON.stringify([...new Set(configsFor(platform).map(c => c.job))])}`)
    }
    process.exit()
  }
  for (const platform of ['ios', 'android']) {
    for (const config of configsFor(platform)) {
      console.log(`${platform}\t${config.job}\t${config.name}\t${screensFor(platform, config).length} screens`)
    }
  }
}
