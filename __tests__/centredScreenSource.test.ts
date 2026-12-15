import fs from 'fs'
import path from 'path'

// A centred Screen scrolls, and React keeps that scroll, offset included, when a component goes from one
// state's screen to another's at the same place in the tree. A key of its own opens each one at its top.
// docs/design-system.md, Large text.

const ROOT = path.join(__dirname, '..', 'src')

// Files whose centred scrolling screen still has no key, to be closed with the screen's own change.
const UNKEYED = ['screens/HistoryScreen.tsx']

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))
    .filter(file => file.endsWith('.tsx'))
}

// The opening tags of Screen in a source, each up to the first `>`, so one whose props run over several
// lines is read whole. A prop that holds a `>` (an arrow, a JSX element) ends the reading there, which is
// enough while `key`, `scroll` and `layout` come before it.
const screens = (source: string): string[] => source.match(/<Screen\b[^>]*/g) ?? []

// What is wrong with the centred screens of one file.
function faults(source: string): string[] {
  const all = screens(source)
  const centred = all.filter(tag => tag.includes('layout="center"'))
  if (all.length < 2) {
    return []
  }
  const keys = centred.map(tag => /\bkey=("[^"]+"|\{[^}]+\})/.exec(tag)?.[1])
  return [
    ...keys.filter(key => key === undefined).map(() => 'no key'),
    ...keys.filter((key, i) => key !== undefined && keys.indexOf(key) !== i).map(key => `key ${key} twice`),
  ]
}

test('the reading sees a missing key and a repeated one, and lets a lone screen be', () => {
  const a = '<Screen key="a" layout="center">'
  expect(faults(`${a} <Screen key="b" layout="center">`)).toEqual([])
  expect(faults(`${a} <Screen layout="center">`)).toEqual(['no key'])
  expect(faults(`${a} ${a}`)).toEqual(['key "a" twice'])
  expect(faults('<Screen layout="center">')).toEqual([])
  expect(faults('<Screen scroll layout="padded"> <Screen scroll layout="center">')).toEqual(['no key'])
  expect(faults('<Screen scroll layout="padded"> <Screen key="a" scroll layout="center">')).toEqual([])
  expect(faults('<Screen key="a" scroll layout="center"> <Screen\n  scroll\n  layout="center"\n  footer={x}>')).toEqual(['no key'])
})

test('a component with several screens gives each centred one its own key', () => {
  const read = files(ROOT).map(file => [path.relative(ROOT, file), fs.readFileSync(file, 'utf8')] as const)
  const centred = read.flatMap(([, source]) => screens(source)).filter(tag => tag.includes('layout="center"'))
  expect(centred.length).toBeGreaterThan(20)
  const faulty = read.map(([name, source]) => [name, faults(source)] as const).filter(([, found]) => found.length > 0)
  expect(faulty.filter(([name]) => !UNKEYED.includes(name))).toEqual([])
  expect(faulty.map(([name]) => name)).toEqual(UNKEYED)
})
