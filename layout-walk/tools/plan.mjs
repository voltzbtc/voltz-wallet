// Turns screens.json and configs.json into what a driver needs: the screens of one configuration with every
// string resolved to the words the app draws, read from the app's own English locale.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WALK = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const locale = read(join(WALK, '../src/i18n/locales/en-US.json'))
export const { screens, leftOut } = read(join(WALK, 'screens.json'))
export const configs = read(join(WALK, 'configs.json'))

// XCUITest refuses some queries by text above 128 characters, and the start of a sentence names it.
const LONGEST = 90

// A string with a value in it is looked for by its longest fixed part.
export function words(marker) {
  if (marker.text !== undefined) {
    return marker.text
  }
  const text = marker.key.split('.').reduce((at, part) => at?.[part], locale)
  if (typeof text !== 'string') {
    throw new Error(`no string ${marker.key} in the English locale`)
  }
  return text.split(/\{\{[^}]*\}\}/).map(part => part.trim()).sort((a, b) => b.length - a.length)[0].slice(0, LONGEST)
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

export function screensFor(platform, config) {
  const wanted = [config.screens, configs.only.screens].filter(list => list?.length)
  return screens
    .filter(screen => (screen.platforms ?? [platform]).includes(platform))
    .filter(screen => wanted.every(list => list.includes(screen.name)))
    .map(screen => ({
      name: screen.name,
      steps: (screen.steps ?? []).map(step => ({
        tap: step.tap && words(step.tap),
        waitFor: step.await && words(step.await),
        scroll: step.scroll,
        times: step.times,
      })),
      expect: screen.expect.map(words),
    }))
}

export function configsFor(platform, job) {
  const only = configs.only.configs
  return configs[platform].filter(c => (!job || c.job === job) && (!only.length || only.includes(c.name)))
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

// Run on its own, it checks that every string resolves and lists what a run would take.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const platform of ['ios', 'android']) {
    for (const config of configsFor(platform)) {
      console.log(`${platform}\t${config.job}\t${config.name}\t${screensFor(platform, config).length} screens`)
    }
  }
}
