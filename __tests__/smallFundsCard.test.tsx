import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import i18n from '../src/i18n'
import { SmallFundsCard } from '../src/components/SmallFundsCard'
import { DirectionBadge } from '../src/components/DirectionBadge'
import type { SparkDeposit } from '../src/wallet/spark'

const deposit = (txid: string, stage: SparkDeposit['stage'], amountSat: number): SparkDeposit => ({
  txid,
  vout: 0,
  amountSat,
  claimable: false,
  stage,
  refundable: stage === 'tooSmall',
})

function texts(deposits: SparkDeposit[], hidden = false): string[] {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<SmallFundsCard deposits={deposits} hidden={hidden} />)
  })
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
  })
}

afterEach(async () => {
  await i18n.changeLanguage('en-US')
})

const parts = [
  deposit('a', 'tooSmall', 420),
  deposit('b', 'tooSmall', 420),
  deposit('c', 'tooSmall', 420),
  deposit('d', 'tooSmall', 420),
]

test('sums only the parts refused for dust, in the words the board approved (pt-BR)', async () => {
  await i18n.changeLanguage('pt-BR')
  const shown = texts([...parts, deposit('young', 'arriving', 90_000), deposit('stuck', 'stuck', 7_000)])
  expect(shown).toEqual([
    'Fundos pequenos demais',
    '1\u00a0680\u00a0sats chegaram em 4 envios. Com a taxa da rede de agora, cada um é pequeno demais para entrar, então ficam fora do seu saldo.',
  ])
})

test('one part has its own sentence (pt-BR)', async () => {
  await i18n.changeLanguage('pt-BR')
  expect(texts([deposit('a', 'tooSmall', 500)])).toContain(
    '500\u00a0sats chegaram num envio pequeno demais para entrar com a taxa da rede de agora, então ficam fora do seu saldo.',
  )
})

test('a hidden balance shows no digits', () => {
  const shown = texts(parts, true).join(' ')
  expect(shown).toContain('••••')
  expect(shown).not.toMatch(/\d/)
})

test('draws nothing without a part refused for dust', () => {
  expect(texts([deposit('young', 'arriving', 500), deposit('stuck', 'stuck', 500)])).toEqual([])
})

// Green marks money that arrived in the balance, which these parts did not.
test('its arrow is not the green of a payment received', () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<SmallFundsCard deposits={parts} />)
  })
  expect(tree.root.findByType(DirectionBadge).props).toMatchObject({ direction: 'received', muted: true })
})
