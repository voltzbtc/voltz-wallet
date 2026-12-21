import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import en from '../src/i18n/locales/en-US.json'

// A text whose value is not handed over shows its raw placeholder, "Use {{domain}} for now", and neither
// the type check nor i18next says a word. Every call of `t` whose key is a string literal, or a condition
// choosing between two (each branch read on its own), or either behind `as`, is read here against what the
// string asks for, with the values written in place as an object literal. Not read: a key built at
// runtime, values held in a variable or spread, and a wrapper around `t`.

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

// The names an object literal hands over, or null where it spreads another one. An object under
// `replace` is the only source i18next interpolates from, the outer names included, so its names are
// the ones given.
function given(node: ts.Expression | undefined): string[] | null {
  if (!node) {
    return []
  }
  if (!ts.isObjectLiteralExpression(node) || node.properties.some(ts.isSpreadAssignment)) {
    return null
  }
  const replace = node.properties.find(p => p.name?.getText().replace(/['"]/g, '') === 'replace')
  if (replace) {
    return ts.isPropertyAssignment(replace) ? given(replace.initializer) : null
  }
  return node.properties.flatMap(p => (p.name ? [p.name.getText().replace(/['"]/g, '')] : []))
}

// The literal keys a call's first argument can be: the string, either branch of a condition, through `as`
// and parentheses.
function keysOf(node: ts.Expression): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text]
  }
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
    return keysOf(node.expression)
  }
  if (ts.isConditionalExpression(node)) {
    return [...keysOf(node.whenTrue), ...keysOf(node.whenFalse)]
  }
  return []
}

function read(name: string, source: string): { calls: number; missing: string[] } {
  // A `.tsx` parse reads `f<T>(x)` as JSX, so only a `.tsx` file is parsed as one.
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind)
  const found = { calls: 0, missing: [] as string[] }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && /^(i18n\.)?t$/.test(node.expression.getText())) {
      const [key, values] = node.arguments
      for (const text of key ? keysOf(key) : []) {
        found.calls += 1
        const has = given(values)
        const lacks = has ? asked(text).filter(value => !has.includes(value)) : []
        found.missing.push(...lacks.map(value => `${name} ${text} without ${value}`))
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
  expect(missing("t('domain.useSharedTitle', { count, replace: { domain } })")).toEqual([])
  expect(missing("t('domain.useSharedTitle', { domain, replace: { name } })")).toEqual(['a.tsx domain.useSharedTitle without domain'])
  expect(missing("t('domain.useSharedTitle', { replace: values })")).toEqual([])
  expect(missing("t('common.cancel')")).toEqual([])
  const without = ['a.tsx domain.useSharedTitle without domain']
  expect(missing("t(ok ? 'domain.useSharedTitle' : 'common.cancel')")).toEqual(without)
  expect(missing("t(ok ? 'common.cancel' : 'domain.useSharedTitle', { name })")).toEqual(without)
  expect(missing("t(ok ? 'common.cancel' : 'domain.useSharedTitle', { domain })")).toEqual([])
  expect(missing("t('domain.useSharedTitle' as const)")).toEqual(without)
  expect(missing("t(`domain.${x}`)")).toEqual([])
  expect(read('a.ts', "const f = <T>(x: T) => x; t('domain.useSharedTitle')").missing).toEqual(without.map(w => w.replace('a.tsx', 'a.ts')))
})

test('every text gets the values its string asks for', () => {
  const all = files(ROOT).map(file => read(path.relative(ROOT, file), fs.readFileSync(file, 'utf8')))
  expect(all.reduce((sum, { calls }) => sum + calls, 0)).toBeGreaterThan(1500)
  expect(all.flatMap(({ missing }) => missing)).toEqual([])
})
