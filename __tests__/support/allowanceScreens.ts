import { bech32m } from '@scure/base'
import type React from 'react'
import { ScrollView, StyleSheet, Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import { Screen } from '../../src/components/Screen'
import { stackedFooter } from '../../src/theme'
import type { AllowanceView } from '../../src/wallet/allowance'

// Helpers for the charges screens' tests, which drive the real components over mocked reads.

export const SPENDER = 'spark1pgss9x7hk2qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq7q8f3um'

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)))

/** A mainnet Spark address for an identity key, or an invoice when fields follow the key. */
export function sparkAddressOf(key: string, extra: number[] = []): string {
  return bech32m.encode('spark', bech32m.toWords(Uint8Array.from([0x0a, 0x21, ...hex(key), ...extra])), false)
}

export const OWN_ADDRESS = sparkAddressOf(`02${'11'.repeat(32)}`)
export const ACCOUNT2_ADDRESS = sparkAddressOf(`03${'22'.repeat(32)}`)
export const OTHER_ADDRESS = sparkAddressOf(`02${'33'.repeat(32)}`)
export const OTHER_INVOICE = sparkAddressOf(`02${'33'.repeat(32)}`, [0x12, 0x02, 0x01, 0x02])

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
  return textsOf(tree.root.findAllByType(Text))
}

/**
 * The texts drawn outside the screen's scrolling body, so in its footer, which stays in view after a tap
 * whatever the body's length or the text size.
 */
export function footerTexts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  // The body is the screen's scroll; FooterAnswer scrolls too, but inside the footer.
  const body = new Set(
    tree.root
      .findAllByType(ScrollView)
      .filter(scroll => scroll.props.testID !== 'footer-answer')
      .flatMap(scroll => scroll.findAllByType(Text)),
  )
  return textsOf(tree.root.findAllByType(Text).filter(node => !body.has(node)))
}

function textsOf(nodes: ReactTestRenderer.ReactTestInstance[]): string[] {
  return nodes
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

/**
 * Every footer a drawn Screen holds sits inside the stacked footer's padding and gap. Screen's footer
 * spans the screen's width, so a footer that is a bare button runs edge to edge. Fails when nothing
 * drawn has a footer, so a state that lost its footer does not pass as padded.
 */
export function expectFootersPadded(tree: ReactTestRenderer.ReactTestRenderer): void {
  const footers = tree.root
    .findAllByType(Screen)
    .map(screen => screen.props.footer as React.ReactElement<{ style?: unknown }> | undefined)
    .filter(footer => footer !== undefined && footer !== null)
  expect(footers.length).toBeGreaterThan(0)
  for (const footer of footers) {
    expect(StyleSheet.flatten(footer!.props.style as never) ?? {}).toMatchObject(stackedFooter)
  }
}
