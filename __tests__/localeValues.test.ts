import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import en from '../src/i18n/locales/en-US.json'

// A text whose value is not handed over shows its raw placeholder, "Use {{domain}} for now", and neither
// the type check nor i18next says a word. Every call of `t` that names its key is read here against what
// the string asks for. Calls with a key built at runtime, or with values not written in place, are not.

const ROOT = path.join(__dirname, '..', 'src')

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))
    .filter(file => /\.tsx?$/.test(file))
}

const stringFor = (key: string): unknown =>
  key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], en)

// The plural forms of a key live beside it, as `key_one` and `key_other`.
const asked = (key: string): string[] => {
  const strings = [key, `${key}_one`, `${key}_other`].map(stringFor).filter((s): s is string => typeof s === 'string')
  return [...new Set(strings.flatMap(s => [...s.matchAll(/\{\{\s*([^},\s]+)/g)].map(match => match[1]!)))]
}

// The names an object literal hands over, or null where it spreads another one.
function given(node: ts.Expression | undefined): string[] | null {
  if (!node) {
    return []
  }
  if (!ts.isObjectLiteralExpression(node) || node.properties.some(ts.isSpreadAssignment)) {
    return null
  }
  return node.properties.flatMap(p => (p.name ? [p.name.getText().replace(/['"]/g, '')] : []))
}

function read(name: string, source: string): { calls: number; missing: string[] } {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found = { calls: 0, missing: [] as string[] }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && /^(i18n\.)?t$/.test(node.expression.getText())) {
      const [key, values] = node.arguments
      if (key && ts.isStringLiteral(key)) {
        found.calls += 1
        const has = given(values)
        const lacks = has ? asked(key.text).filter(value => !has.includes(value)) : []
        found.missing.push(...lacks.map(value => `${name} ${key.text} without ${value}`))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

test('the reading sees a value left out, with other values given or none', () => {
  const missing = (source: string) => read('a.tsx', source).missing
  expect(missing("t('domain.useSharedTitle')")).toEqual(['a.tsx domain.useSharedTitle without domain'])
  expect(missing("i18n.t('domain.useSharedTitle', { name })")).toEqual(['a.tsx domain.useSharedTitle without domain'])
  expect(missing("t('domain.useSharedTitle', { domain })")).toEqual([])
  expect(missing("t('domain.useSharedTitle', { domain: shared })")).toEqual([])
  expect(missing("t('common.cancel')")).toEqual([])
})

test('every text gets the values its string asks for', () => {
  const all = files(ROOT).map(file => read(path.relative(ROOT, file), fs.readFileSync(file, 'utf8')))
  expect(all.reduce((sum, { calls }) => sum + calls, 0)).toBeGreaterThan(1500)
  expect(all.flatMap(({ missing }) => missing)).toEqual([])
})
