import ReactTestRenderer from 'react-test-renderer'
import { ConfirmBody, type ConfirmRequest } from '../../src/components/ConfirmSheet'
import { GradientButton } from '../../src/components/GradientButton'

type Tree = ReactTestRenderer.ReactTestRenderer

// The question on screen now, whether in a ConfirmSheet or inside another sheet, or null.
export function question(tree: Tree): ConfirmRequest | null {
  return tree.root.findAllByType(ConfirmBody)[0]?.props.request ?? null
}

// Presses a button of the question by its label, as the person answering does.
export async function answerQuestion(tree: Tree, label: string): Promise<void> {
  const button = tree.root
    .findAllByType(ConfirmBody)[0]
    ?.findAllByType(GradientButton)
    .find(node => node.props.label === label)
  if (!button) {
    throw new Error(`no question button labelled ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    button.props.onPress()
  })
}

// ConfirmBody ignores its confirm for 500 ms from when a question appears in place or changes, timed on
// performance.now. A person reads the question before answering, so this presses with that clock moved
// past the window for the press alone, which holds under real and fake timers and fires no timer.
const READ_MS = 500

// Swapped by hand and put back, never through jest.spyOn, since under real timers the React Native
// preset's `performance.now` is already a jest.fn, which spyOn would rewrite and mockRestore would leave
// empty.
export async function answerAfterReading(tree: Tree, label: string): Promise<void> {
  const now = performance.now
  performance.now = () => now.call(performance) + READ_MS
  try {
    await answerQuestion(tree, label)
  } finally {
    performance.now = now
  }
}

export async function confirmQuestion(tree: Tree): Promise<void> {
  const asked = question(tree)
  if (!asked) {
    throw new Error('no question on screen')
  }
  await answerQuestion(tree, asked.confirm)
}
