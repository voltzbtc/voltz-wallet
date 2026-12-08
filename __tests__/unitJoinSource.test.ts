import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// A visible figure and its unit are joined by withUnit (U+00A0), so a narrow line never breaks between
// them. A plain space between an interpolated figure and a unit in src fails here.

const ROOT = join(__dirname, '..')
const PLAIN_JOIN = [
  /\} \$\{[^}]*(?:ticker|asset|[uU]nit|sats)/,
  /\} (?:BTC|sats|USDB|DePix|USD)\b/,
  /\} \{[\w.()]*(?:unit|ticker)/,
  /> \{[\w.]*(?:unit|ticker)\}/,
]
// Joins that only reach a screen reader, which speaks the space and never wraps a line.
const SPOKEN = [
  { file: 'src/screens/RedeemSpark.tsx', text: "`${formatSats(shownSat)} ${t('common.sats')}`" },
  { file: 'src/screens/HomeScreen.tsx', text: '`${h.amount} ${h.unit}`' },
  { file: 'src/components/IncomingBanner.tsx', text: '`${figure} ${unit}`' },
  { file: 'src/components/ReceivedOverlay.tsx', text: '`${fmt(value)} ${unit}`' },
]

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sources(path)
    }
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

describe('number and unit joins', () => {
  it('uses a plain space nowhere on screen text but the spoken joins', () => {
    const hits: string[] = []
    for (const path of sources(join(ROOT, 'src'))) {
      const file = relative(ROOT, path)
      if (file.startsWith('src/i18n/')) {
        continue
      }
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.trimStart().startsWith('//')) {
            return
          }
          if (PLAIN_JOIN.some(re => re.test(line)) && !SPOKEN.some(s => s.file === file && line.includes(s.text))) {
            hits.push(`${file}:${i + 1}: ${line.trim()}`)
          }
        })
    }
    expect(hits).toEqual([])
  })

  it('keeps the spoken allowlist honest', () => {
    for (const s of SPOKEN) {
      expect(readFileSync(join(ROOT, s.file), 'utf8')).toContain(s.text)
    }
  })
})
