import { atLeastDefault, type TextSizes } from '../textSize'
import { font } from '../theme'

const CARD_HEIGHT = 68

// Every card is the same height, since the drag moves cards by whole slots: 68 at the default text size,
// and past it the name's line and the id's take what they grow by, so the air around them stays.
export function walletCardHeight(sizes: TextSizes): number {
  const { growth } = atLeastDefault(sizes)
  return CARD_HEIGHT + font.leading.base * (growth(font.size.base) - 1) + font.leading.sm * (growth(font.size.sm) - 1)
}
