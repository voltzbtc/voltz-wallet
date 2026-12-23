import { cardAddressFontSize } from '../src/wallet/addressCard'
import { textWidth } from '../src/wallet/receipt'

describe('the estimate a line is broken and sized with', () => {
  // Measured in ems, the wider of Roboto and San Francisco in bold, or of the platform's own font for the
  // script, on an Android 16 emulator and with Core Text.
  test.each([
    ['WWWWWWWWWWWWWWWWWWWWWWWWW', 24.3],
    ['MMMMWWWW HAMBURGUERIA', 14.96],
    ['MERCADO DO MORUMBI', 11.48],
    ['HAMBURGUERIA GOURMET', 12.93],
    ['ЖЕЛЕЗНОДОРОЖНЫЙ МАГАЗИН', 15.8],
    ['mmmmwwwwmmmmwwww@usevoltz.app', 19.89],
    ['seunome@usevoltz.app', 10.89],
    ['இருபத்தொன்று காபி கடை', 15.46],
  ])('is no narrower than %s is drawn', (text, ems) => {
    expect(textWidth(text, 1)).toBeGreaterThanOrEqual(ems)
  })

  test('counts nothing for a mark over a letter, nor for a direction mark', () => {
    expect(textWidth('ที่', 10)).toBe(textWidth('ท', 10))
    expect(textWidth(`\u200F21`, 10)).toBe(textWidth('21', 10))
  })

  test('keeps an address of wide letters inside the card, and an ordinary one at the size it had', () => {
    const wide = 'mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm@usevoltz.app'
    expect(cardAddressFontSize(wide, 936, 72) * (32 * 0.88 + 7.5)).toBeLessThanOrEqual(936)
    expect(cardAddressFontSize('mellowpanda55@usevoltz.app', 936, 72)).toBe(Math.floor(936 / (26 * 0.6)))
  })
})
