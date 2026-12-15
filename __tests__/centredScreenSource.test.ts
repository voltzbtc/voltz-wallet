import fs from 'fs'
import path from 'path'

// A centred Screen scrolls, and React keeps that scroll, offset included, when a component goes from one
// state's screen to another's at the same place in the tree. A key of its own opens each one at its top.
// docs/design-system.md, Large text.

const ROOT = path.join(__dirname, '..', 'src')

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))
    .filter(file => file.endsWith('.tsx'))
}

// The opening tags of Screen in a source, each up to the end of its first line of props or its `>`.
const screens = (source: string): string[] => source.match(/<Screen\b[^>]*/g) ?? []

// What is wrong with the centred screens of one file.
function faults(source: string): string[] {
  const all = screens(source)
  const centred = all.filter(tag => tag.includes('layout="center"') && !/\sscroll\b/.test(tag))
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
  expect(faults('<Screen scroll layout="padded"> <Screen scroll layout="center">')).toEqual([])
})

test('a component with several screens gives each centred one its own key', () => {
  const read = files(ROOT).map(file => [path.relative(ROOT, file), fs.readFileSync(file, 'utf8')] as const)
  const centred = read.flatMap(([, source]) => screens(source)).filter(tag => tag.includes('layout="center"'))
  expect(centred.length).toBeGreaterThan(20)
  expect(read.map(([name, source]) => [name, faults(source)]).filter(([, found]) => found!.length > 0)).toEqual([])
})
