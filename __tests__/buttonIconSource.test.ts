import fs from 'fs'
import path from 'path'

// An icon in a button follows the label beside it, so it is 18, and 22 with a heavier line on Send and
// Receive, the two actions a wallet opens on. docs/design-system.md, Icons.

const ROOT = path.join(__dirname, '..', 'src')

// A key of the PIN pad, which has no label beside it.
const KEYS = ['screens/PinScreen.tsx']

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))
    .filter(file => file.endsWith('.tsx'))
}

// The TabIcon handed to an `icon` prop, behind a condition or not, over one line or several.
const icons = (source: string): string[] =>
  [...source.matchAll(/\bicon=\{(?:[^{}<]|\{[^{}]*\})*(<TabIcon\b[\s\S]*?\/>)/g)].map(([, tag]) => tag.replace(/\s+/g, ' '))

const isRight = (tag: string): boolean =>
  /size=\{18\}/.test(tag) || (/name="(send|receive)"/.test(tag) && /size=\{22\}/.test(tag) && /strokeWidth=\{3\}/.test(tag))

it('the reading sees an icon on one line, behind a condition and over several lines', () => {
  expect(icons('<B icon={<TabIcon name="share" color={c.a} />} />')).toEqual(['<TabIcon name="share" color={c.a} />'])
  expect(icons('<B icon={on ? <TabIcon name={x} size={18} /> : undefined} />')).toEqual(['<TabIcon name={x} size={18} />'])
  expect(icons('<B\n icon={\n on ? (\n <TabIcon\n name={x}\n size={20}\n />\n ) : undefined\n }\n/>')).toEqual([
    '<TabIcon name={x} size={20} />',
  ])
  expect(isRight('<TabIcon name="share" color={c.a} />')).toBe(false)
  expect(isRight('<TabIcon name={x} size={20} />')).toBe(false)
  expect(isRight('<TabIcon name="share" size={22} strokeWidth={3} />')).toBe(false)
})

it('every button draws its icon at the size of its place', () => {
  const read = files(ROOT)
    .filter(file => !KEYS.includes(path.relative(ROOT, file)))
    .flatMap(file => icons(fs.readFileSync(file, 'utf8')).map(tag => ({ file: path.relative(ROOT, file), tag })))
  expect(read.length).toBeGreaterThan(35)
  expect(read.filter(({ tag }) => !isRight(tag))).toEqual([])
})
