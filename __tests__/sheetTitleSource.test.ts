import fs from 'fs'
import path from 'path'

// A sheet's title and a section's are words people read, so at the largest text sizes they come down in
// size before a line breaks inside one. docs/design-system.md, Large text.

const ROOT = path.join(__dirname, '..', 'src')

// The titles that are not words, or that fit another way, each named by what its tag carries and why.
// One title is exempt, never its file: a second title in the same file without the props still fails.
const OTHERWISE: { file: string; tag: RegExp; why: string }[] = [
  {
    file: 'screens/DomainWalletsScreen.tsx',
    tag: /tone="default"/,
    why: 'the title is a domain, which fits only by breaking',
  },
  {
    file: 'components/AmountSheet.tsx',
    tag: /\badjustsFontSizeToFit\b/,
    why: 'the title stays on one line and shrinks to it',
  },
]

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name),
    )
    .filter(file => file.endsWith('.tsx'))
}

// Every Txt drawn as a subheading, as its opening tag. A prop's arrow would end the tag early, and no
// title has one.
const titles = (source: string): string[] =>
  (source.match(/<Txt\b[^>]*>/g) ?? []).filter(tag => tag.includes('role="subheading"'))
const whole = (tag: string): boolean => /\bwholeWords\b/.test(tag)

test('the reading tells a title that keeps its words from one that does not', () => {
  const found = titles(
    '<Txt role="subheading" wholeWords>a</Txt> <Txt\n role="subheading"\n tone="muted">b</Txt> <Txt role="body">c</Txt>',
  )
  expect(found.map(whole)).toEqual([true, false])
})

test('every subheading keeps its words whole, or says here why not', () => {
  const read = files(ROOT).map(
    file => [path.relative(ROOT, file), titles(fs.readFileSync(file, 'utf8'))] as const,
  )
  expect(read.flatMap(([, tags]) => tags).length).toBeGreaterThan(20)
  const loose = read.flatMap(([name, tags]) =>
    tags
      .filter(tag => !whole(tag))
      .filter(tag => !OTHERWISE.some(other => other.file === name && other.tag.test(tag)))
      .map(tag => `${name} ${tag}`),
  )
  expect(loose).toEqual([])
  // Each exemption holds exactly one title, so it cannot grow to cover a second.
  for (const { file, tag } of OTHERWISE) {
    const own = read
      .find(([name]) => name === file)![1]
      .filter(found => !whole(found) && tag.test(found))
    expect(own).toHaveLength(1)
  }
})
