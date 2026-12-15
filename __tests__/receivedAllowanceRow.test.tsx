import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, StyleSheet, Text } from 'react-native'
import i18n from '../src/i18n'
import { ReceivedAllowanceRow } from '../src/components/ReceivedAllowanceRow'
import { TabIcon } from '../src/components/TabIcon'
import { Touch } from '../src/components/Touch'
import { palettes, radius, space, touch } from '../src/theme'
import type { AllowanceView } from '../src/wallet/allowance'
import { usdbFigure } from '../src/wallet/allowanceFormat'
import { texts, USDB, viewOf } from './support/allowanceScreens'

// A row with a control beside its text stacks the control under the text below the regroup width,
// so the text keeps the full width and no label breaks mid-word at the largest text size (I3).

const start = Dimensions.get('window')

function setScale(fontScale: number): void {
  const window = { ...start, width: 402, height: 874, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}

afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

const row = (chargeable: boolean, onCharge = jest.fn()) => (
  <ReceivedAllowanceRow
    view={viewOf()}
    name="Marina"
    until="13/01/2027"
    divider={false}
    chargeable={chargeable}
    onCharge={onCharge}
    block={null}
    outcome={null}
  />
)

function render(chargeable: boolean, onCharge = jest.fn()): ReactTestRenderer.ReactTestRenderer {
  let root!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    root = ReactTestRenderer.create(row(chargeable, onCharge))
  })
  return root
}

const chipOf = (root: ReactTestRenderer.ReactTestRenderer) => root.root.findByType(Touch)

// The host View that holds the chip.
function holderOf(root: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance {
  let node = chipOf(root).parent
  while (node && typeof node.type !== 'string') {
    node = node.parent
  }
  return node!
}

test('at the largest text size Cobrar goes under the text, across the row', () => {
  setScale(3.1)
  const onCharge = jest.fn()
  const root = render(true, onCharge)
  const holder = StyleSheet.flatten(holderOf(root).props.style)
  expect(holder.flexDirection).not.toBe('row')
  const chip = chipOf(root)
  expect(StyleSheet.flatten(chip.props.style).alignSelf).toBe('stretch')
  expect(chip.props.role).toBe('button')
  expect(chip.props.disabled).toBe(false)
  ReactTestRenderer.act(() => chip.props.onPress())
  expect(onCharge).toHaveBeenCalledTimes(1)
})

test('at the default text size the row keeps Cobrar beside the text', () => {
  setScale(1)
  const root = render(true)
  expect(StyleSheet.flatten(holderOf(root).props.style).flexDirection).toBe('row')
  expect(StyleSheet.flatten(chipOf(root).props.style).alignSelf).toBeUndefined()
})

test.each([1, 3.1])('at a font scale of %s a row that cannot charge keeps its chip disabled', fontScale => {
  setScale(fontScale)
  const root = render(false)
  const chip = chipOf(root)
  expect(chip.props.disabled).toBe(true)
  expect(chip.props.state).toEqual({ disabled: true })
  expect(chip.props.role).toBe('button')
})

// Kept across the change, the text's box would carry the height it had in the column as its width in
// the row, 595pt of a 402pt window, with Cobrar past the edge (see Regroup).
test('a text size changed with the list open lays the row out on views mounted for it', () => {
  setScale(3.1)
  const root = render(true)
  const stacked = holderOf(root)
  setScale(1)
  const beside = holderOf(root)
  expect(StyleSheet.flatten(beside.props.style).flexDirection).toBe('row')
  expect(beside === stacked).toBe(false)
  setScale(3.1)
  expect(holderOf(root) === beside).toBe(false)
})

test('a row that stays on one side of the regroup keeps its views', () => {
  setScale(1)
  const root = render(true)
  const beside = holderOf(root)
  ReactTestRenderer.act(() => root.update(row(false)))
  expect(holderOf(root) === beside).toBe(true)
  setScale(1.1)
  expect(holderOf(root) === beside).toBe(true)
})

describe('a row no longer active', () => {
  const t = (key: string, args?: Record<string, unknown>) => i18n.t(key, args).replace(/[\u00a0\u202f]/g, ' ')

  const renderView = (view: AllowanceView): ReactTestRenderer.ReactTestRenderer => {
    let root!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      root = ReactTestRenderer.create(
        <ReceivedAllowanceRow
          view={view}
          name="Marina"
          until="13/01/2027"
          divider={false}
          chargeable={false}
          onCharge={jest.fn()}
          block={null}
          outcome={null}
        />,
      )
    })
    return root
  }

  test.each(['revoked', 'expired', 'exhausted'] as const)(
    'one %s draws its terms and its status, with no figure left and no Cobrar',
    status => {
      const root = renderView(viewOf({ status }))
      expect(texts(root)).toEqual([
        'Marina',
        t('allowance.row.limits', { total: usdbFigure(USDB(21)), date: '13/01/2027' }),
        t(`allowance.status.${status}`),
      ])
      expect(root.root.findAllByType(Touch)).toHaveLength(0)
    },
  )

  test('one with no total says so in its terms', () => {
    expect(texts(renderView(viewOf({ status: 'revoked', maxTotal: null })))).toContain(
      t('allowance.row.limits', { total: t('allowance.row.unlimited'), date: '13/01/2027' }),
    )
  })

  test('an active one keeps what a charge can take and what is left, and no status', () => {
    const root = renderView(viewOf())
    expect(texts(root)).toEqual([
      'Marina',
      t('allowance.received.limits', { per: usdbFigure(USDB(2.1)), remaining: usdbFigure(USDB(18.9)) }),
      t('allowance.received.until', { date: '13/01/2027' }),
      t('allowance.charge.button'),
    ])
  })
})

test.each([
  [1, 1],
  [3.1, 2],
])('at a font scale of %s the name takes up to %s line(s)', (fontScale, lines) => {
  setScale(fontScale)
  const name = render(true).root.findAllByType(Text).find(node => node.props.children === 'Marina')
  expect(name?.props.numberOfLines).toBe(lines)
})

test.each([1, 3.1])('at a font scale of %s Cobrar is a chip of the control corner and the touch height', fontScale => {
  setScale(fontScale)
  const chip = chipOf(render(true))
  const style = StyleSheet.flatten(chip.props.style)
  expect(style).toMatchObject({
    borderRadius: radius.md,
    borderCurve: 'continuous',
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    justifyContent: 'center',
    backgroundColor: palettes.dark.surfaceRaised,
  })
  expect(style.paddingVertical).toBeUndefined()
  expect(StyleSheet.flatten(chip.props.children.props.style)).toMatchObject({ gap: space.sm, justifyContent: 'center' })
  expect(chip.findByType(TabIcon).props.size).toBe(18)
})
