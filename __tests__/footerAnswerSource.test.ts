import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import * as ts from 'typescript'

// Everything a footer draws above its actions goes inside one FooterAnswer (docs/design-system.md,
// "Large text"). Screen stacks its footer under the body with no cap, so an answer, a summary, a
// caption or a row that sits loose in a footer grows with the text size until the body or the action
// leaves the screen. FooterAnswer caps what it holds and scrolls it inside itself.
//
// The scan works from what may stand outside FooterAnswer, so a component it has never seen is
// reported rather than passed.

const ROOT = join(__dirname, '..')
const DIRS = [join(ROOT, 'src', 'screens'), join(ROOT, 'src', 'components')]
// Boxes that draw nothing of their own. What they hold is read in turn.
const LAYOUT = new Set(['View', 'Row', 'FooterAction', 'Fragment'])
// The actions themselves. What they hold is their own label.
const ACTIONS = new Set(['GradientButton', 'Touch'])
// A footer's actions that draw their own answer above them, inside one FooterAnswer, when given one.
// What the screen passes as that answer is then inside FooterAnswer and is not read; the component's
// own source is held to the rule below, so the rule moves with it.
const ACTIONS_WITH_ANSWER = new Set(['SaveFooter'])
// Drawn in the place of the action while the screen reads, at that action's size, so nothing stands
// under it to be pushed off.
const IN_THE_ACTIONS_PLACE = [
  'src/screens/LoginScreen.tsx Skeleton',
  'src/screens/ReceiptCheckScreen.tsx Skeleton',
]

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return tsxFiles(path)
    }
    return path.endsWith('.tsx') ? [path] : []
  })
}

const hasAttribute = (node: ts.Node, attribute: string): boolean => {
  const attributes = ts.isJsxElement(node)
    ? node.openingElement.attributes
    : ts.isJsxSelfClosingElement(node)
      ? node.attributes
      : undefined
  return attributes?.properties.some(one => ts.isJsxAttribute(one) && one.name.getText() === attribute) ?? false
}

type Footer = {
  line: number
  // What the footer draws outside FooterAnswer that is neither a layout box nor an action.
  loose: { tag: string; line: number }[]
  // The most FooterAnswers one state of the footer can draw. Two of them would take two thirds of the
  // window between them.
  answers: number
}

// Reads what a node of a file draws, following the names it reads (a footer kept in a const, a const
// inside a footer, a helper that returns the button, a name assigned later) to what they hold in that file.
// `drawn` names the props a component draws as they come, so one read outside FooterAnswer is loose.
function readerOf(source: string, name: string, drawn: string[] = []) {
  const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const held = new Map<string, ts.Node[]>()
  const hold = (key: string, node: ts.Node): void => {
    held.set(key, [...(held.get(key) ?? []), node])
  }
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      hold(node.name.text, node.initializer)
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      hold(node.name.text, node.body)
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      hold(node.left.text, node.right)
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

  // Answers how many FooterAnswers the node can draw at once, and reports what it draws loose.
  const read = (node: ts.Node, loose: Footer['loose'], seen: Set<string>): number => {
    const tag = tagOf(node)
    if (tag === 'FooterAnswer') {
      return 1
    }
    if (tag !== null && ACTIONS.has(tag)) {
      return 0
    }
    if (tag !== null && ACTIONS_WITH_ANSWER.has(tag)) {
      return hasAttribute(node, 'answer') ? 1 : 0
    }
    if (tag !== null && !LAYOUT.has(tag.replace(/^React\./, ''))) {
      loose.push({ tag, line: lineOf(node) })
      return 0
    }
    if (ts.isJsxText(node) && node.text.trim() !== '') {
      loose.push({ tag: 'text', line: lineOf(node) })
    }
    if (ts.isConditionalExpression(node)) {
      return Math.max(...[node.whenTrue, node.whenFalse].map(branch => read(branch, loose, seen)))
    }
    // What a condition names is asked about, not drawn.
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return read(node.right, loose, seen)
    }
    let answers = 0
    if (ts.isIdentifier(node) && isReference(node) && drawn.includes(node.text)) {
      loose.push({ tag: node.text, line: lineOf(node) })
    }
    if (ts.isIdentifier(node) && isReference(node) && held.has(node.text) && !seen.has(node.text)) {
      const next = new Set(seen).add(node.text)
      answers += Math.max(...held.get(node.text)!.map(value => read(value, loose, next)))
    }
    ts.forEachChild(node, child => {
      answers += read(child, loose, seen)
    })
    return answers
  }

  return { sf, read, lineOf, tagOf }
}

// Every footer of a file, and what each one draws.
function footersOf(source: string, name = 'source.tsx'): Footer[] {
  const { sf, read, lineOf } = readerOf(source, name)
  const footers: Footer[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText() === 'footer' &&
      node.initializer &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression
    ) {
      const loose: Footer['loose'] = []
      const answers = read(node.initializer.expression, loose, new Set())
      footers.push({ line: lineOf(node), loose, answers })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return footers
}

const footer = (inside: string): Footer[] => footersOf(`const A = () => <Screen footer={${inside}} />`)

test('the scan finds a loose answer, inline or through a const, and passes a wrapped one', () => {
  expect(footer('<View><ErrorBox message="x" /><GradientButton /></View>')).toEqual([
    { line: 1, loose: [{ tag: 'ErrorBox', line: 1 }], answers: 0 },
  ])

  const viaConst = [
    'function A() {',
    '  const answer = <Notice tone="warning"><Txt>x</Txt></Notice>',
    '  const footer = (<View>{answer}<GradientButton /></View>)',
    '  return <Screen footer={footer} />',
    '}',
  ].join('\n')
  expect(footersOf(viaConst)).toEqual([{ line: 4, loose: [{ tag: 'Notice', line: 2 }], answers: 0 }])

  const wrapped = [
    'function A() {',
    '  const answer = <Notice tone="warning"><Txt>x</Txt></Notice>',
    '  const footer = (<View><FooterAnswer>{answer}<ErrorBox message="y" /></FooterAnswer><GradientButton /></View>)',
    '  return <Screen footer={footer} />',
    '}',
  ].join('\n')
  expect(footersOf(wrapped)).toEqual([{ line: 4, loose: [], answers: 1 }])
})

test.each([
  ['a summary row', '<View><View><FigureRow label="3 people" /></View><FooterAnswer /><GradientButton /></View>', 'FigureRow'],
  ['a caption', '<View><FooterAnswer /><StreetCaption /><GradientButton /></View>', 'StreetCaption'],
  ['a line of text', '<View>{over && <Txt role="caption">x</Txt>}<GradientButton /></View>', 'Txt'],
  ['a row of label and value', '<><Row><Txt>x</Txt></Row><GradientButton /></>', 'Txt'],
])('the scan finds %s above the action', (_what, inside, tag) => {
  expect(footer(inside)[0].loose.map(one => one.tag)).toEqual([tag])
})

test('the scan follows a name assigned later and a helper, and reads no label of an action as loose', () => {
  const assigned = [
    'function A() {',
    '  let action = null',
    '  if (over) {',
    '    action = <Txt>x</Txt>',
    '  }',
    '  return <Screen footer={<View>{action}</View>} />',
    '}',
  ].join('\n')
  expect(footersOf(assigned)[0].loose).toEqual([{ tag: 'Txt', line: 4 }])

  const helper = [
    'function bar(label) {',
    '  return <View><Skeleton /><GradientButton label={label} /></View>',
    '}',
    'const A = () => <Screen footer={bar("x")} />',
  ].join('\n')
  expect(footersOf(helper)[0].loose).toEqual([{ tag: 'Skeleton', line: 2 }])

  expect(footer('<View><Touch><Txt>word</Txt></Touch><GradientButton icon={<TabIcon />} /></View>')[0].loose).toEqual([])
})

test('the scan reads what a condition draws and not what it asks', () => {
  const asked = (inside: string) =>
    footersOf(
      [
        'function A() {',
        '  const summary = <FigureRow label="3 people" />',
        `  return <Screen footer={<View>${inside}<GradientButton /></View>} />`,
        '}',
      ].join('\n'),
    )[0]
  const drawn = [{ tag: 'FigureRow', line: 2 }]
  expect(asked('{(summary || answer) && <FooterAnswer>{summary}</FooterAnswer>}')).toEqual({ line: 3, loose: [], answers: 1 })
  expect(asked('{summary ? <FooterAnswer /> : null}')).toEqual({ line: 3, loose: [], answers: 1 })
  expect(asked('{over && summary}').loose).toEqual(drawn)
  expect(asked('{over ? null : summary}').loose).toEqual(drawn)
  expect(asked('{summary ?? null}').loose).toEqual(drawn)
})

test('the scan counts the answers one state can draw, not those of two branches', () => {
  expect(footer('<View><FooterAnswer />{bad && <FooterAnswer />}<GradientButton /></View>')[0].answers).toBe(2)
  expect(footer('<View>{held ? <FooterAnswer /> : <FooterAnswer />}<GradientButton /></View>')[0].answers).toBe(1)
})

test('the scan reads SaveFooter as the actions, and its answer as the one FooterAnswer it draws', () => {
  expect(footer('<SaveFooter shown label="Save" answer={error ? <ErrorBox message="x" /> : undefined} />')).toEqual([
    { line: 1, loose: [], answers: 1 },
  ])
  expect(footer('<SaveFooter shown label="Save" />')).toEqual([{ line: 1, loose: [], answers: 0 }])
  expect(footer('<View><FooterAnswer /><SaveFooter answer={<ErrorBox />} /></View>')[0].answers).toBe(2)
  expect(footer('<View><Txt>x</Txt><SaveFooter /></View>')[0].loose).toEqual([{ tag: 'Txt', line: 1 }])
})

// What SaveFooter returns, read as a footer is: the scan above passes it as the actions, so this is what
// holds it to the rule. A screen's answer reaches it as the `answer` prop.
type Drawn = Footer & { tags: string[] }

function saveFooterReturns(source: string): Drawn[] {
  const { sf, read, lineOf, tagOf } = readerOf(source, 'SaveFooter.tsx', ['answer'])
  const component = sf.statements.find(
    (one): one is ts.FunctionDeclaration => ts.isFunctionDeclaration(one) && one.name?.text === 'SaveFooter',
  )
  const returns: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression) {
      returns.push(node.expression)
    }
    // A return inside a nested function, an event handler, is not what the component draws.
    if (!ts.isFunctionLike(node)) {
      ts.forEachChild(node, visit)
    }
  }
  if (component?.body) {
    ts.forEachChild(component.body, visit)
  }
  return returns.map(expression => {
    const loose: Footer['loose'] = []
    const answers = read(expression, loose, new Set())
    const tags: string[] = []
    const collect = (node: ts.Node): void => {
      const tag = tagOf(node)
      if (tag !== null) {
        tags.push(tag)
      }
      ts.forEachChild(node, collect)
    }
    collect(expression)
    return { line: lineOf(expression), loose, answers, tags }
  })
}

test('SaveFooter draws nothing above its button outside FooterAnswer, and one FooterAnswer at most', () => {
  const returns = saveFooterReturns(readFileSync(join(ROOT, 'src', 'components', 'SaveFooter.tsx'), 'utf8'))
  // The check reads the footer that holds the button and the answer, not only the empty gap.
  const withButton = returns.filter(one => one.tags.includes('GradientButton'))
  expect(withButton).toHaveLength(1)
  expect(withButton[0].answers).toBe(1)
  expect(returns.flatMap(one => one.loose.map(({ tag, line }) => `src/components/SaveFooter.tsx:${line} ${tag}`))).toEqual([])
  expect(returns.filter(one => one.answers > 1)).toEqual([])
})

test('the SaveFooter check finds its answer or a line drawn outside FooterAnswer', () => {
  const component = (body: string) =>
    `export function SaveFooter({ shown, answer }) {\n  return (<View>${body}{shown ? <GradientButton /> : null}</View>)\n}`
  expect(saveFooterReturns(component('{answer ? <FooterAnswer>{answer}</FooterAnswer> : null}'))[0].loose).toEqual([])
  expect(saveFooterReturns(component('{answer}'))[0].loose).toEqual([{ tag: 'answer', line: 2 }])
  expect(saveFooterReturns(component('<FooterAnswer>{answer}</FooterAnswer><Txt>x</Txt>'))[0].loose).toEqual([
    { tag: 'Txt', line: 2 },
  ])
})

describe('the footers of src/screens and src/components', () => {
  const files = DIRS.flatMap(tsxFiles)
  const footers = files.flatMap(file =>
    footersOf(readFileSync(file, 'utf8'), file).map(found => ({ file: relative(ROOT, file), ...found })),
  )

  test('are all read', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(footers.length).toBeGreaterThan(35)
    expect(footers.filter(one => one.answers === 1).length).toBeGreaterThan(15)
  })

  test('draw nothing above their actions outside FooterAnswer', () => {
    const loose = footers.flatMap(one =>
      one.loose
        .filter(({ tag }) => !IN_THE_ACTIONS_PLACE.includes(`${one.file} ${tag}`))
        .map(({ tag, line }) => `${one.file}:${line} ${tag} in the footer at line ${one.line}`),
    )
    expect(loose).toEqual([])
  })

  test('draw one FooterAnswer at a time', () => {
    expect(footers.filter(one => one.answers > 1).map(one => `${one.file}:${one.line}`)).toEqual([])
  })
})
