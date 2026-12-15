import { Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import type { AllowanceView } from '../../src/wallet/allowance'

// Helpers for the charges screens' tests, which drive the real components over mocked reads.

export const SPENDER = 'spark1pgss9x7hk2qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq7q8f3um'

export const USDB = (dollars: number): bigint => BigInt(Math.round(dollars * 1_000_000))

export function viewOf(overrides: Partial<AllowanceView> = {}): AllowanceView {
  return {
    id: 'allowance-1',
    ownerAddress: 'spark1owner',
    spenderAddress: SPENDER,
    tokenIdentifier: 'usdb',
    maxPerPayment: USDB(2.1),
    maxTotal: USDB(21),
    spentAmount: USDB(2.1),
    expiryTime: 1_800_000_000n,
    status: 'active',
    ...overrides,
  }
}

/** Every string drawn, in order, as one array. */
export function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root
    .findAllByType(Text)
    .map(node => {
      const children = node.props.children as unknown
      return Array.isArray(children) ? children.join('') : typeof children === 'string' ? children : ''
    })
    .filter(text => text.length > 0)
    // Amounts are grouped and joined to their unit with no-break spaces.
    .map(text => text.replace(/[\u00a0\u202f]/g, ' '))
}

/**
 * Presses the nearest pressable above the text drawn exactly as `label`, the last one drawn when `last`
 * (a sheet's button comes after the screen's); throws when there is none.
 */
export function pressText(tree: ReactTestRenderer.ReactTestRenderer, label: string, last = false): void {
  const matches = tree.root.findAllByType(Text).filter(n => n.props.children === label)
  const node = last ? matches[matches.length - 1] : matches[0]
  if (!node) {
    throw new Error(`no text ${label} in ${JSON.stringify(texts(tree))}`)
  }
  let at: ReactTestRenderer.ReactTestInstance | null = node
  while (at && typeof at.props.onPress !== 'function') {
    at = at.parent
  }
  if (!at) {
    throw new Error(`nothing pressable above ${label}`)
  }
  ;(at.props.onPress as () => void)()
}

/** Lets pending promises and the given time run, inside act. */
export async function settle(ms = 0): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
}
