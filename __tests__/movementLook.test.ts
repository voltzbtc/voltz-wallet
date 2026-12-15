import { movementLook } from '../src/components/movementLook'

// The one look History, an asset's movements and the balance for charges give a movement's amount.
// The screens' own suites pin how each draws it; this pins the rule they share.

describe('a movement amount', () => {
  test('that failed is in the danger tone and struck through, whichever way it went', () => {
    for (const arrived of [true, false]) {
      const look = movementLook('failed', arrived)
      expect(look.tone).toBe('danger')
      expect(look.style?.textDecorationLine).toBe('line-through')
    }
  })

  test('that is pending is muted and not struck, even when it is arriving', () => {
    for (const arrived of [true, false]) {
      expect(movementLook('pending', arrived)).toEqual({ tone: 'muted', style: undefined })
    }
  })

  test('that settled takes the success tone only when it arrived', () => {
    expect(movementLook('complete', true)).toEqual({ tone: 'success', style: undefined })
    expect(movementLook('completed', true)).toEqual({ tone: 'success', style: undefined })
    expect(movementLook('complete', false)).toEqual({ tone: 'default', style: undefined })
    expect(movementLook('completed', false)).toEqual({ tone: 'default', style: undefined })
  })
})
