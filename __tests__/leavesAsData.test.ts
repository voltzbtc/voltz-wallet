import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import { isDataLine } from '../src/i18n'

// A text that leaves the app, through Share, mail, the clipboard or a file, is data, and a line `t` says for the
// screen can open with a mark nobody sees. So every line that reaches an exit is one of two things, a key on the
// list in src/i18n/index.ts, or said by asData. This reads each call of an exit and follows its text back, through
// the constants, the assignments, the state and the helpers of the same file, to the `t` behind it.
//
// It does not read a text that arrives in a property or from an awaited call, one that another file composes with
// `t` of its own, what a field is filled with, or an exit called by a name that is not in EXITS.

const ROOT = path.join(__dirname, '..', 'src')

// Each exit with the arguments that are text. The others are a picture, a file or a callback.
const EXITS: readonly [RegExp, readonly number[]][] = [
  [/^Share\.share$/, [0, 1]],
  [/^shareAddressText$/, [0]],
  [/^shareCardImage$/, [1, 2]],
  [/^shareCsvFile$/, [0, 1, 2]],
  [/^sharePdfFile$/, [1, 2, 3]],
  [/^helpMailUrl$/, [0, 1]],
  [/^\w*[mM]ail\.open$/, [0, 1, 2]],
  [/^Clipboard\.setString$/, [0]],
  [/^Linking\.openURL$/, [0]],
  // The stable receive panel hands its text to Receive, which shares it.
  [/^onShareable$/, [0]],
]

// A receipt is written once, for the paper that is drawn, and its text takes the isolates off its figures
// (receiptText). namesInLines.test.ts holds that text to what was written.
const CLEANED = ['screens/MerchantScreen.tsx t handed to chargeReceiptFor']

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(path.join(dir, entry.name)) : path.join(dir, entry.name)))
    .filter(file => /\.tsx?$/.test(file))
}

type Found = { exits: number; lines: number; loose: string[] }

const isFunction = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)

const names = (binding: ts.BindingName): string[] =>
  ts.isIdentifier(binding)
    ? [binding.text]
    : binding.elements.flatMap(element => (ts.isBindingElement(element) ? names(element.name) : []))

type Declared =
  | { of: ts.FunctionLikeDeclaration; at: number }
  | { value: ts.Expression; name: ts.BindingName; scope: ts.Node }
  | { fn: ts.FunctionLikeDeclaration }

// The declaration a name has where it is used, the nearest one out.
function declared(use: ts.Identifier): Declared | null {
  for (let scope: ts.Node = use.parent; scope; scope = scope.parent) {
    const at = isFunction(scope) ? scope.parameters.findIndex(p => names(p.name).includes(use.text)) : -1
    if (isFunction(scope) && at >= 0) {
      return { of: scope, at }
    }
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name?.text === use.text) {
          return { fn: statement }
        }
        const list = ts.isVariableStatement(statement) ? statement.declarationList.declarations : []
        const found = list.find(d => names(d.name).includes(use.text))
        if (found?.initializer) {
          return { value: found.initializer, name: found.name, scope }
        }
      }
    }
  }
  return null
}

// The name a function is called by, through the hook that may wrap it.
function calledAs(fn: ts.FunctionLikeDeclaration): string | null {
  if (ts.isFunctionDeclaration(fn)) {
    return fn.name?.text ?? null
  }
  let at: ts.Node = fn.parent
  while (ts.isCallExpression(at) || ts.isParenthesizedExpression(at)) {
    at = at.parent
  }
  return ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) ? at.name.text : null
}

const callsOf = (name: string, scope: ts.Node): ts.CallExpression[] => {
  const out: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === name) {
      out.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return out
}

// What a variable is given after it is declared, by assignment, by a push on a list, or by the setter of its state.
function laterValues(binding: ts.BindingName, use: string, scope: ts.Node): ts.Expression[] {
  if (ts.isArrayBindingPattern(binding)) {
    const setter = names(binding)[1]
    return setter === undefined ? [] : callsOf(setter, scope).flatMap(call => [...call.arguments])
  }
  const out = callsOf(`${use}.push`, scope).flatMap(call => [...call.arguments])
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === use) {
      out.push(node.right)
    }
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return out
}

const literals = (key: ts.Expression): string[] | null => {
  if (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) {
    return [key.text]
  }
  if (ts.isAsExpression(key) || ts.isParenthesizedExpression(key)) {
    return literals(key.expression)
  }
  if (ts.isConditionalExpression(key)) {
    const [yes, no] = [literals(key.whenTrue), literals(key.whenFalse)]
    return yes && no ? [...yes, ...no] : null
  }
  return null
}

const isAsData = (node: ts.Expression): boolean => ts.isCallExpression(node) && node.expression.getText() === 'asData'

function read(name: string, source: string): Found {
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind)
  const found: Found = { exits: 0, lines: 0, loose: [] }

  const follow = (node: ts.Node, seen: Set<ts.Node>): void => {
    // What is awaited is an answer from elsewhere, not a text written here.
    if (seen.has(node) || ts.isTypeNode(node) || ts.isAwaitExpression(node)) {
      return
    }
    seen.add(node)
    if (ts.isCallExpression(node)) {
      if (isAsData(node)) {
        return
      }
      const said = node.expression
      const bound = ts.isIdentifier(said) ? declared(said) : null
      if (isAsData(said) || (bound && 'value' in bound && isAsData(bound.value))) {
        found.lines += 1
        node.arguments.forEach(argument => follow(argument, seen))
        return
      }
      if (/^(i18n\.)?t$/.test(said.getText()) && !(bound && 'of' in bound)) {
        found.lines += 1
        const keys = node.arguments[0] ? literals(node.arguments[0]) : null
        found.loose.push(
          ...(keys ?? [node.arguments[0]?.getText() ?? '']).filter(key => !isDataLine(key)).map(key => `${name} ${key}`),
        )
        node.arguments.slice(1).forEach(argument => follow(argument, seen))
        return
      }
    }
    if (ts.isPropertyAccessExpression(node)) {
      follow(node.expression, seen)
      return
    }
    if (ts.isPropertyAssignment(node)) {
      follow(node.initializer, seen)
      return
    }
    if (ts.isIdentifier(node)) {
      const what = declared(node)
      if (what === null) {
        return
      }
      if ('of' in what) {
        // A helper reached through its call takes what that call hands it, which is read there.
        if (seen.has(what.of)) {
          return
        }
        const called = calledAs(what.of)
        const calls = called === null ? [] : callsOf(called, file)
        calls.forEach(call => call.arguments[what.at] && follow(call.arguments[what.at]!, seen))
        return
      }
      if ('fn' in what) {
        seen.add(what.fn)
        follow(what.fn.body!, seen)
        return
      }
      if (/^useTranslation\(/.test(what.value.getText())) {
        const taker = ts.isCallExpression(node.parent) ? node.parent.expression.getText() : node.parent.getText()
        found.loose.push(...(node.text === 't' ? [`${name} t handed to ${taker}`] : []))
        return
      }
      follow(what.value, seen)
      laterValues(what.name, node.text, what.scope).forEach(value => follow(value, seen))
      return
    }
    ts.forEachChild(node, child => follow(child, seen))
  }

  const visit = (node: ts.Node): void => {
    const exit = ts.isCallExpression(node) ? EXITS.find(([called]) => called.test(node.expression.getText())) : undefined
    if (ts.isCallExpression(node) && exit) {
      found.exits += 1
      exit[1].forEach(at => node.arguments[at] && follow(node.arguments[at]!, new Set()))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { ...found, loose: [...new Set(found.loose)] }
}

test('every line that leaves the app is said as data', () => {
  const all = files(ROOT).map(file => read(path.relative(ROOT, file), fs.readFileSync(file, 'utf8')))
  expect(all.flatMap(found => found.loose)).toEqual(CLEANED)
  // The walk still finds the exits there are, and the lines behind them.
  expect(all.reduce((sum, found) => sum + found.exits, 0)).toBeGreaterThanOrEqual(55)
  expect(all.reduce((sum, found) => sum + found.lines, 0)).toBeGreaterThanOrEqual(30)
})

const HOOK = 'const { t } = useTranslation()\n'
test.each<[string, string, string[]]>([
  ['a key in place', "Share.share({ message: t('home.title') })", ['home.title']],
  ['a key on the list', "Share.share({ message: t('receive.lnShareMessage', { address }) })", []],
  ['a key said by asData', "Share.share({ message: asData(t)('home.title') })", []],
  ['the constant asData gave', "const said = asData(t)\nClipboard.setString(said('home.title'))", []],
  ['a constant', "const line = t('home.title')\nmail.open(url, `${line} ${key}`, null)", ['home.title']],
  ['an assignment', "let line = ''\nline = t('home.title')\nshareAddressText(line)", ['home.title']],
  ['a list', "const lines = [name]\nlines.push(t('home.title'))\nshareAddressText(lines.join('\\n'))", ['home.title']],
  ['state', "const [text, setText] = useState('')\nsetText(t('home.title'))\nClipboard.setString(text)", ['home.title']],
  ['a helper', "const send = (text: string) => Share.share({ message: text })\nsend(t('home.title'))", ['home.title']],
  ['what a helper answers', "const body = () => t('home.title')\nhelpMailUrl(subject, body())", ['home.title']],
  ['a key chosen between two', "Share.share({ message: t(on ? 'home.title' : 'drawer.walletName') })", ['home.title']],
  ['a key made at runtime', 'Share.share({ message: t(`home.${part}`) })', ['`home.${part}`']],
  ['`t` handed to a builder', 'shareAddressText(receiptText(receipt, t))', ['t handed to receiptText']],
  ['asData handed to a builder', 'shareAddressText(receiptText(receipt, asData(t)))', []],
  ['a helper used for the screen as well', "const line = (say: T) => say('home.title')\nconst shown = line(t)\nshareAddressText(line(asData(t)))", []],
  ['the picture beside the text', "shareCardImage(draw(t), 'x', 'y', 'z', live)", []],
])('the walk reads %s', (_what, body, loose) => {
  expect(read('x.tsx', `function X() {\n${HOOK}${body}\n}`).loose).toEqual(loose.map(text => `x.tsx ${text}`))
})
