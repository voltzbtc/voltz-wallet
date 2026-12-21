import React from 'react'
import fs from 'fs'
import path from 'path'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import { ReviewNote } from '../src/components/ReviewNote'
import { Txt } from '../src/components/Txt'
import { space } from '../src/theme'

jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})

const render = (node: React.ReactElement) => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(node)
  })
  return tree
}

describe('ReviewNote', () => {
  // The line the review footer wrote inline before, kept here as the control the component is held to.
  const inline = StyleSheet.create({ error: { marginBottom: space.md } })

  test('draws the same host tree as the muted caption it replaces', () => {
    const note = render(<ReviewNote>Check History before sending again.</ReviewNote>).toJSON()
    const before = render(
      <Txt role="caption" tone="muted" style={inline.error}>
        Check History before sending again.
      </Txt>,
    ).toJSON()

    expect(note).toEqual(before)
  })

  test('differs from a caption of another tone, so the comparison above can fail', () => {
    const note = render(<ReviewNote>x</ReviewNote>).toJSON()
    const other = render(
      <Txt role="caption" tone="danger" style={inline.error}>
        x
      </Txt>,
    ).toJSON()

    expect(note).not.toEqual(other)
  })

  test('owns the space below it and draws no fill or outline', () => {
    const tree = render(<ReviewNote>x</ReviewNote>)
    const style = StyleSheet.flatten(tree.root.findByType(Txt).props.style)

    expect(style).toEqual({ marginBottom: space.md })
  })
})

// The seven notes of Send's review sit between its ErrorBox and its first button, in this order. Read
// from the source because no single state of the screen shows all seven at once.
describe("Send's review footer", () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/screens/SendSpark.tsx'), 'utf8')
  const start = source.indexOf('const reviewAction =')
  const footer = source.slice(start, source.indexOf('<GradientButton', start))

  test('is read from the region that holds the review action', () => {
    expect(start).toBeGreaterThan(-1)
    expect(footer).toContain('<ErrorBox')
  })

  test('draws no muted caption of its own', () => {
    expect(footer).not.toMatch(/<Txt\b/)
  })

  test('draws each note through ReviewNote, under its condition and in order', () => {
    const notes = [...footer.matchAll(/\{([^{}]+?) && \(?\s*<ReviewNote>\s*\{t\(\s*([^)]*?)\)\}/g)].map(
      match => [match[1].trim(), match[2].replace(/\s+/g, ' ').trim()],
    )

    expect(notes).toEqual([
      ['(spentQuote?.uncertain || doubtLeft) && !dollarDoubt', "'send.checkHistory'"],
      [
        '(feeMoved || quoteUpdated || quoteStale)',
        "quoteStale ? 'send.quoteStale' : feeMoved ? 'send.feeMovedReview' : 'send.quoteUpdated'",
      ],
      ['movedTicker !== null', "'send.assetMoved', { ticker: movedTicker }"],
      ['skippedOffer', "'send.nameOffersOnchain'"],
      ['paysRecordSpark', "'send.namePaysSpark'"],
      ['sendStage !== null', "sendStage === 'converting' ? 'send.stageConverting' : 'send.stageSending'"],
    ])
    // The dollar note is worded before render (the sale's floor or whole-balance case), so it holds text, not a t() call.
    const dollar = footer.indexOf('{dollarNote !== null && <ReviewNote>{dollarNote}</ReviewNote>}')
    expect(dollar).toBeGreaterThan(footer.indexOf("<ReviewNote>{t('send.checkHistory')}"))
    expect(dollar).toBeLessThan(footer.indexOf('(feeMoved || quoteUpdated || quoteStale)'))
    expect(footer.match(/<ReviewNote>/g)).toHaveLength(7)
  })
})
