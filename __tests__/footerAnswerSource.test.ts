import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import * as ts from 'typescript'

// A footer answer never pushes the action (docs/design-system.md, "Large text"). Screen stacks its
// footer under the body with no cap, so an ErrorBox or a Notice that sits loose in a footer grows
// with the text size until the action below it leaves the screen. Every one goes through
// FooterAnswer, which caps the answer and scrolls it inside itself.

const ROOT = join(__dirname, '..')
const DIRS = [join(ROOT, 'src', 'screens'), join(ROOT, 'src', 'components')]
const ANSWERS = new Set(['ErrorBox', 'Notice'])

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return tsxFiles(path)
    }
    return path.endsWith('.tsx') ? [path] : []
  })
}

type Loose = { footer: number; tag: string; line: number }

// Every ErrorBox or Notice a footer renders outside FooterAnswer, following the names the footer
// reads (a footer kept in a const, or a const inside a footer) to their declarations in the file.
function looseAnswers(source: string, name = 'source.tsx'): Loose[] {
  const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const decls = new Map<string, ts.Node[]>()
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      decls.set(node.name.text, [...(decls.get(node.name.text) ?? []), node.initializer])
    }
    ts.forEachChild(node, collect)
  }
  collect(sf)
  const lineOf = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const tagOf = (node: ts.Node): string | null =>
    ts.isJsxElement(node)
      ? node.openingElement.tagName.getText()
      : ts.isJsxSelfClosingElement(node)
        ? node.tagName.getText()
        : null

  // A name read as a value, not a property, key or attribute that happens to share it (styles.footer).
  const isReference = (node: ts.Identifier): boolean => {
    const parent = node.parent
    return !(
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      (ts.isPropertyAssignment(parent) && parent.name === node) ||
      ts.isJsxAttribute(parent)
    )
  }

  const loose: Loose[] = []
  const walk = (node: ts.Node, inside: boolean, footer: number, seen: Set<string>): void => {
    const tag = tagOf(node)
    if (tag !== null && ANSWERS.has(tag) && !inside) {
      loose.push({ footer, tag, line: lineOf(node) })
    }
    const nowInside = inside || tag === 'FooterAnswer'
    if (ts.isIdentifier(node) && isReference(node) && decls.has(node.text) && !seen.has(node.text)) {
      const next = new Set(seen).add(node.text)
      decls.get(node.text)!.forEach(init => walk(init, nowInside, footer, next))
    }
    ts.forEachChild(node, child => walk(child, nowInside, footer, seen))
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText() === 'footer' &&
      node.initializer &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression
    ) {
      walk(node.initializer.expression, false, lineOf(node), new Set())
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return loose
}

test('the scan finds a loose answer, inline or through a const, and passes a wrapped one', () => {
  const inline = `const A = () => <Screen footer={<View><ErrorBox message="x" /><GradientButton /></View>} />`
  expect(looseAnswers(inline)).toEqual([{ footer: 1, tag: 'ErrorBox', line: 1 }])

  const viaConst = [
    'function A() {',
    '  const answer = <Notice tone="warning"><Txt>x</Txt></Notice>',
    '  const footer = (<View>{answer}<GradientButton /></View>)',
    '  return <Screen footer={footer} />',
    '}',
  ].join('\n')
  expect(looseAnswers(viaConst)).toEqual([{ footer: 4, tag: 'Notice', line: 2 }])

  const wrapped = [
    'function A() {',
    '  const answer = <Notice tone="warning"><Txt>x</Txt></Notice>',
    '  const footer = (<View><FooterAnswer>{answer}<ErrorBox message="y" /></FooterAnswer><GradientButton /></View>)',
    '  return <Screen footer={footer} />',
    '}',
  ].join('\n')
  expect(looseAnswers(wrapped)).toEqual([])
})

test('no footer in src/screens or src/components renders an ErrorBox or a Notice outside FooterAnswer', () => {
  const files = DIRS.flatMap(tsxFiles)
  expect(files.length).toBeGreaterThan(50)
  const found = files.flatMap(file =>
    looseAnswers(readFileSync(file, 'utf8'), file).map(
      ({ footer, tag, line }) => `${relative(ROOT, file)}:${line} ${tag} in the footer at line ${footer}`,
    ),
  )
  expect(found).toEqual([])
})
