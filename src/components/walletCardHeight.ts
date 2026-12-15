import { font } from '../theme'

const CARD_HEIGHT = 68

// Every card is the same height, since the drag moves cards by whole slots: 68 at the default text size,
// and past it the name's line and the id's take what they grow by, so the air around them stays.
export function walletCardHeight(fontScale: number): number {
  return CARD_HEIGHT + (font.leading.base + font.leading.sm) * Math.max(0, fontScale - 1)
}
