// Opens each screen of screens.json over the stand-in wallet and looks for the words its photo is checked
// by. It draws no layout, and what the repository mocks under Jest (the drawer, the camera, the sortable
// lists) it cannot see, so those screens are named below and only a device answers for them.
import { execFileSync } from 'node:child_process'
import { screens } from '../screens.json'

jest.setTimeout(60000)

const UNSEEN = {
  drawer: 'the drawer is mocked',
  history: 'the tabs sit in the mocked drawer',
  'history-detail': 'the tabs sit in the mocked drawer',
  'receipt-share': 'the tabs sit in the mocked drawer',
  'history-export': 'the tabs sit in the mocked drawer',
  buy: 'the tabs sit in the mocked drawer',
  wallets: 'the wallet list is mocked',
  scan: 'the camera is mocked',
  'charge-paid-printed': 'the receipt is drawn by native code',
  'charge-pt-intro-end': 'the receipt is drawn by native code',
  'charge-paid-no-answer': 'the receipt is drawn by native code',
  'charge-pt-paid-no-answer': 'the receipt is drawn by native code',
  'charge-ar-failed': 'a change of direction starts the app again',
  'charge-ar-intro-end': 'a change of direction starts the app again',
  'charge-ar-receipt': 'a change of direction starts the app again',
  'charge-ar-receipt-end': 'a change of direction starts the app again',
  'receipt-pt-share': 'the tabs sit in the mocked drawer',
}
// Named apart from process, since the app's Babel configuration writes process.env values into the code it
// compiles, and a cached file would keep the first run's.
const { env } = process
const ONLY = (env.WALK_ONLY ?? '').split(',').filter(Boolean)

// Each screen is one launch, so each gets its own modules, React included.
let act

// React hands an error no boundary caught to window, which Jest's node environment does not have.
globalThis.window ??= globalThis
window.dispatchEvent ??= event => {
  console.error('uncaught in the tree:', String(event?.error?.stack ?? event?.message).slice(0, 600))
  return true
}

const wait = ms => act(async () => { await new Promise(done => setTimeout(done, ms)) })

/** Every string on screen and every label a screen reader is given, as the drivers read them. */
function drawn(tree) {
  const found = []
  const visit = node => {
    if (node === null || node === undefined) {
      return
    }
    if (typeof node === 'string') {
      found.push(node)
      return
    }
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node.props?.accessibilityLabel) {
      found.push(String(node.props.accessibilityLabel))
    }
    // An empty field shows its hint, and both drivers read it as the field's text.
    if (node.props?.placeholder && !node.props.value) {
      found.push(String(node.props.placeholder))
    }
    const text = (node.children ?? []).filter(c => typeof c === 'string').join('')
    if (text) {
      found.push(text)
    }
    ;(node.children ?? []).filter(c => typeof c !== 'string').forEach(visit)
  }
  visit(tree.toJSON())
  return found
}

async function open(name) {
  const { Settings, Platform } = require('react-native')
  Platform.OS = 'ios'
  Settings.get = key => (key === 'walkScreen' ? name : undefined)
  const React = require('react')
  const ReactTestRenderer = require('react-test-renderer')
  act = ReactTestRenderer.act
  require('../standin/network')
  const Root = require('../standin/Root').default
  let tree
  await act(async () => { tree = ReactTestRenderer.create(React.createElement(Root)) })
  return tree
}

function pressable(tree, text, same) {
  const spoken = node => {
    const own = []
    const visit = n => (typeof n === 'string' ? own.push(n) : n.children.forEach(visit))
    visit(node)
    return [String(node.props.accessibilityLabel ?? ''), own.join('')]
  }
  const live = n => typeof n.props.onPress === 'function' && !n.props.disabled && !n.props.accessibilityState?.disabled
  return tree.root.findAll(n => live(n) && spoken(n).some(s => same(s, text))).at(-1)
}

// The plan is an ES module, which this Jest does not load, so node prints it.
const plan = JSON.parse(execFileSync('node', ['--input-type=module', '-e',
  "import { screensFor } from './layout-walk/tools/plan.mjs'; console.log(JSON.stringify(screensFor('ios', { screens: 'all' })))",
], { encoding: 'utf8', cwd: `${__dirname}/../..` }))
const byName = Object.fromEntries(plan.map(s => [s.name, s]))
const exactly = (a, b) => a.toLowerCase() === b.toLowerCase()
const within = (a, b) => a.toLowerCase().includes(b.toLowerCase())

for (const { name } of screens) {
  const run = byName[name] && !UNSEEN[name] && (!ONLY.length || ONLY.includes(name)) ? test : test.skip
  run(name, async () => {
    jest.resetModules()
    const tree = await open(name)
    const until = async (text, says = within, seconds = 12) => {
      for (let i = 0; i < seconds * 10; i++) {
        if (drawn(tree).some(s => says(s, text))) {
          return true
        }
        await wait(100)
      }
      return false
    }
    const missing = []
    for (const step of byName[name].steps) {
      if (step.waitFor && !(await until(step.waitFor, step.exact ? exactly : within))) {
        missing.push(`waited for "${step.waitFor}"`)
      }
      if (step.tap) {
        await until(step.tap)
        // A control can be drawn disabled until the reads behind it answer, so the tap waits for it.
        const find = () => pressable(tree, step.tap, exactly) ?? pressable(tree, step.tap, within)
        for (let i = 0; i < 50 && !find(); i++) {
          await wait(100)
        }
        const target = find()
        if (target) {
          await act(async () => { target.props.onPress({ nativeEvent: {} }) })
          await wait(400)
        } else {
          missing.push(`nothing to tap named "${step.tap}"`)
        }
      }
    }
    for (const text of byName[name].expect) {
      if (!(await until(text))) {
        missing.push(`no "${text}"`)
      }
    }
    if (missing.length || env.WALK_SHOW) {
      console.log(`${name}: ${missing.join('; ')}\n${[...new Set(drawn(tree))].join(' | ')}`)
    }
    expect(missing).toEqual([])
  })
}
