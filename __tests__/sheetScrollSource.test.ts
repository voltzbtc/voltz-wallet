import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import * as ts from 'typescript'

// Sheet scrolls what it is given, so no sheet's button is cut off at the largest text sizes. One that
// takes `ownScroll` has to bring that scroll itself, and one that does not must bring none, since a
// scroll inside a scroll of the same direction never moves and a list inside one stops virtualising
// (docs/design-system.md, "Large text").

const ROOT = join(__dirname, '..')
// The sheets that bring their own, and why the default does not do.
const OWN_SCROLL = [
  // A virtualised list under a search field.
  'src/components/AssetPickerSheet.tsx',
  // The keypad stands still under what scrolls.
  'src/components/AmountSheet.tsx',
  // ConfirmBody is the scroll, the same one that stands inside other sheets.
  'src/components/ConfirmSheet.tsx',
  // A question stands in the form's place while the form stays mounted, hidden.
  'src/components/LnAddressSheet.tsx',
  // The detail, the note editor and the receipt take turns, each opening at its top.
  'src/components/TransactionDetailSheet.tsx',
  // A question stands in the list's place.
  'src/components/WalletPickerSheet.tsx',
  // The question and the receipt take turns, each opening at its top.
  'src/components/WithdrawalSection.tsx',
  // A question stands in the form's place.
  'src/screens/ContactsScreen.tsx',
].sort()

const SCROLLS = new Set(['ScrollView', 'FlatList', 'SectionList', 'SheetBody'])
// A window of its own, so what it holds is not inside the sheet that mounts it.
const WINDOWS = new Set(['Sheet', 'Modal'])

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return tsxFiles(path)
    }
    return path.endsWith('.tsx') ? [path] : []
  })
}

type Found = { file: string; line: number; own: boolean; scrolls: string[] }

// Every Sheet drawn in the sources, with the scrolls reached from its children through the components
// and the consts they name, whichever file declares them.
function sheetsOf(sources: { file: string; text: string }[]): Found[] {
  const files = sources.map(({ file, text }) => {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const held = new Map<string, ts.Node>()
    const collect = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        held.set(node.name.text, node.initializer)
      } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
        held.set(node.name.text, node.body)
      }
      ts.forEachChild(node, collect)
    }
    collect(sf)
    return { file, sf, held }
  })
  type File = (typeof files)[number]

  const declared = (name: string, from: File): { node: ts.Node; file: File } | null => {
    // A const of another file is out of reach here, a component is not.
    const places = /^[A-Z]/.test(name) ? [from, ...files] : [from]
    const file = places.find(one => one.held.has(name))
    return file ? { node: file.held.get(name)!, file } : null
  }

  const read = (node: ts.Node, file: File, seen: Set<ts.Node>, found: Set<string>): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      const tag = opening.tagName.getText()
      if (WINDOWS.has(tag)) {
        return
      }
      if (SCROLLS.has(tag)) {
        const across = opening.attributes.properties.some(one => one.name?.getText() === 'horizontal')
        if (!across) {
          found.add(tag)
          return
        }
      }
    }
    if (ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node.parent) && !ts.isJsxAttribute(node.parent)) {
      const held = declared(node.text, file)
      if (held && !seen.has(held.node)) {
        seen.add(held.node)
        read(held.node, held.file, seen, found)
      }
    }
    ts.forEachChild(node, child => read(child, file, seen, found))
  }

  return files.flatMap(file => {
    const sheets: Found[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'Sheet') {
        const found = new Set<string>()
        node.children.forEach(child => read(child, file, new Set(), found))
        sheets.push({
          file: file.file,
          line: file.sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          own: node.openingElement.attributes.properties.some(one => one.name?.getText() === 'ownScroll'),
          scrolls: [...found].sort(),
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(file.sf)
    return sheets
  })
}

const only = (...texts: string[]) => sheetsOf(texts.map((text, i) => ({ file: `${i}.tsx`, text })))[0]!

test('the scan finds a scroll inline, through a const and through a component of another file', () => {
  expect(only('const A = () => <Sheet><View><ScrollView /></View></Sheet>').scrolls).toEqual(['ScrollView'])
  expect(only('function A() { const list = <FlatList />; return <Sheet ownScroll>{list}</Sheet> }')).toEqual({
    file: '0.tsx',
    line: 1,
    own: true,
    scrolls: ['FlatList'],
  })
  expect(
    only('const A = () => <Sheet><Body /></Sheet>', 'export function Body() { return <SheetBody>x</SheetBody> }').scrolls,
  ).toEqual(['SheetBody'])
})

test('the scan passes a sheet inside a sheet, a sideways scroll and a plain body', () => {
  expect(only('const A = () => <Sheet><Sheet ownScroll><FlatList /></Sheet></Sheet>').scrolls).toEqual([])
  expect(only('const A = () => <Sheet><ScrollView horizontal><Txt /></ScrollView></Sheet>').scrolls).toEqual([])
  expect(only('const A = () => <Sheet><Txt>x</Txt><GradientButton /></Sheet>').scrolls).toEqual([])
})

describe('the sheets of src', () => {
  const sheets = sheetsOf(
    tsxFiles(join(ROOT, 'src')).map(file => ({ file: relative(ROOT, file), text: readFileSync(file, 'utf8') })),
  )
  const at = (list: Found[]) => list.map(one => `${one.file}:${one.line} ${one.scrolls.join(', ')}`.trim())

  test('are all read', () => {
    expect(sheets.length).toBeGreaterThan(20)
  })

  test('bring their own scroll only where the list above says why', () => {
    expect([...new Set(sheets.filter(one => one.own).map(one => one.file))].sort()).toEqual(OWN_SCROLL)
  })

  test('bring a scroll when they say so', () => {
    expect(at(sheets.filter(one => one.own && one.scrolls.length === 0))).toEqual([])
  })

  test('bring none into the one Sheet draws', () => {
    expect(at(sheets.filter(one => !one.own && one.scrolls.length > 0))).toEqual([])
  })
})
