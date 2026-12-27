import React, { Profiler } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, Platform, StyleSheet, Text as NativeText } from 'react-native'
import { FontScaleProvider, Text, TextInput, brokenWord } from '../src/components/Text'
import { Field } from '../src/components/Field'
import { ScreenTitle } from '../src/components/ScreenTitle'
import { SectionLabel } from '../src/components/SectionLabel'
import { Txt } from '../src/components/Txt'
import de from '../src/i18n/locales/de.json'

// A text measured at one system text size and kept across a change to another is drawn at the new
// size inside its old box, cut until the app is reopened. The app's Text is a new text at each size,
// which is what makes the platform measure it again.

const start = Dimensions.get('window')

function setWindow(change: Partial<typeof start>): void {
  const window = { ...Dimensions.get('window'), ...change }
  ReactTestRenderer.act(() => {
    Dimensions.set({ window, screen: window })
  })
}

afterEach(() => {
  setWindow(start)
})

function mountCounter(): { ref: (node: unknown) => void; mounts: () => number } {
  let count = 0
  return {
    ref: (node: unknown) => {
      if (node) {
        count += 1
      }
    },
    mounts: () => count,
  }
}

test('a text size change mounts every text again, and nothing else does', () => {
  const plain = mountCounter()
  const role = mountCounter()
  ReactTestRenderer.act(() => {
    ReactTestRenderer.create(
      <FontScaleProvider>
        <Text ref={plain.ref}>plain</Text>
        <Txt ref={role.ref} role="display">
          R$ 76,61
        </Txt>
      </FontScaleProvider>,
    )
  })
  expect([plain.mounts(), role.mounts()]).toEqual([1, 1])

  // Rotating or resizing the window keeps the size of the type, so the texts stay as they are.
  setWindow({ width: start.width + 100 })
  expect([plain.mounts(), role.mounts()]).toEqual([1, 1])

  setWindow({ fontScale: 3.12 })
  expect([plain.mounts(), role.mounts()]).toEqual([2, 2])

  setWindow({ fontScale: 1 })
  expect([plain.mounts(), role.mounts()]).toEqual([3, 3])
})

// Android lays a text out for the density it is given and keeps the glyphs it drew for the one before, so
// a foldable's other display shows it cut or at the wrong size. The field sets its own glyphs again, and
// mounting it would close the keyboard of a phone unfolded while typing.
test('a display of another density mounts every text again, and leaves a field with its focus', () => {
  const plain = mountCounter()
  const whole = mountCounter()
  const field = mountCounter()
  ReactTestRenderer.act(() => {
    ReactTestRenderer.create(
      <FontScaleProvider>
        <Text ref={plain.ref}>plain</Text>
        <Text ref={whole.ref} wholeWords>
          whole
        </Text>
        <TextInput ref={field.ref} value="bc1qtyped" onChangeText={() => undefined} />
      </FontScaleProvider>,
    )
  })
  // Unfolding moves the width with the density, or the density alone.
  setWindow({ scale: start.scale + 0.5, width: start.width + 300 })
  expect([plain.mounts(), whole.mounts(), field.mounts()]).toEqual([2, 2, 1])

  setWindow({ scale: start.scale, width: start.width + 300 })
  expect([plain.mounts(), whole.mounts(), field.mounts()]).toEqual([3, 3, 1])
})

// A field measures its text as a text does, so it is mounted again at a new size too. The value is
// the caller's state and comes back with it; the focus does not, which closes the keyboard.
test('a text size change mounts a field again with the value it held', () => {
  const field = mountCounter()
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <TextInput ref={field.ref} value="bc1qtyped" onChangeText={() => undefined} />
        <Field value="note" onChangeText={() => undefined} />
      </FontScaleProvider>,
    )
  })
  const values = () => tree.root.findAll(n => typeof n.type === 'string' && n.props.value !== undefined).map(n => n.props.value)
  expect(field.mounts()).toBe(1)
  setWindow({ fontScale: 3.12 })
  expect(field.mounts()).toBe(2)
  expect(values()).toEqual(['bc1qtyped', 'note'])
})

describe('a label that keeps its words whole', () => {
  it('reads where a line break falls inside a word, and how much of the word fit', () => {
    expect(brokenWord('Frase de recuperação', ['Frase de ', 'recuperaç', 'ão'])?.share).toBeCloseTo(9 / 11)
    expect(brokenWord('Converted', ['Conv', 'erted'])?.share).toBeCloseTo(4 / 9)
  })

  it('reads breaks between words, after a hyphen or a slash, and a single line as whole', () => {
    expect(brokenWord('Frase de recuperação', ['Frase de ', 'recuperação'])).toBeNull()
    expect(brokenWord('e-mail address', ['e-', 'mail address'])).toBeNull()
    expect(brokenWord('on/off', ['on/', 'off'])).toBeNull()
    expect(brokenWord('Converted', ['Converted'])).toBeNull()
  })

  it('reads a break after an ellipsis as whole, so a title may name a shortened address', () => {
    expect(brokenWord('Cobrar de spark1…syc4dln3', ['Cobrar de ', 'spark1…', 'syc4dln3'])).toBeNull()
    expect(brokenWord('Cobrar de spark1…syc4dln3', ['Cobrar de ', 'spark1…', 'syc4dln', '3'])?.share).toBeCloseTo(7 / 8)
  })

  it('reads a run without spaces as one word, unless the text wraps where the system breaks it', () => {
    for (const [first, second] of [['開くウォ', 'レットを選択'], ['恢复', '钱包'], ['승인 검', '토'], ['กู้คืน', 'กระเป๋าเงิน']] as const) {
      expect(brokenWord(first + second, [first, second])).not.toBeNull()
      expect(brokenWord(first + second, [first, second], true)).toBeNull()
    }
    // A word of another script inside such a text is still a word.
    expect(brokenWord('先にFaceID', ['先にFac', 'eID'], true)?.share).toBeCloseTo(3 / 6)
  })

  it('reads a break between two Hangul syllables as inside a word where the system keeps Korean words', () => {
    expect(brokenWord('로그인되었습니다', ['로그인되', '었습니다'], true)).toBeNull()
    expect(brokenWord('로그인되었습니다', ['로그인되', '었습니다'], true, true)?.share).toBeCloseTo(4 / 8)
    expect(brokenWord('복구 문구를 적어두세요', ['복구 ', '문구를 ', '적어두세', '요'], true, true)?.share).toBeCloseTo(4 / 5)
    expect(brokenWord('복구 문구를 적어두세요', ['복구 ', '문구를 ', '적어두세요'], true, true)).toBeNull()
    // A number or a Latin word meets its Korean ending at a place the line may end, and the word it
    // ends is measured from there.
    expect(brokenWord('24시간 기다리기', ['24', '시간 기다리기'], true, true)).toBeNull()
    expect(brokenWord('PIN이 필요해요', ['PIN', '이 필요해요'], true, true)).toBeNull()
    expect(brokenWord('24시간동안', ['24시간', '동안'], true, true)?.share).toBeCloseTo(2 / 4)
    // The other scripts without spaces still wrap where the system breaks them.
    expect(brokenWord('恢复钱包', ['恢复', '钱包'], true, true)).toBeNull()
  })

  it('does not read lines that do not add up to the text', () => {
    expect(brokenWord('Frase de recuperação', ['Frase de', 'recuperação'])).toBeNull()
  })

  function laidOut(tree: ReactTestRenderer.ReactTestRenderer, lines: string[]): void {
    const host = tree.root.findByType(NativeText)
    ReactTestRenderer.act(() => {
      host.props.onTextLayout({ nativeEvent: { lines: lines.map(text => ({ text })) } })
    })
  }
  // The size the label draws at, after the system text size, which React Native applies on top.
  const size = (tree: ReactTestRenderer.ReactTestRenderer): number =>
    StyleSheet.flatten(tree.root.findByType(NativeText).props.style).fontSize
  const cap = (tree: ReactTestRenderer.ReactTestRenderer): unknown =>
    tree.root.findByType(NativeText).props.maxFontSizeMultiplier

  it('shrinks itself by its size when a word breaks, until the word fits, never below the default', () => {
    setWindow({ fontScale: 3.12 })
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Text wholeWords style={{ fontSize: 16, lineHeight: 22 }}>
            recuperação
          </Text>
        </FontScaleProvider>,
      )
    })
    expect(size(tree)).toBe(16)
    laidOut(tree, ['recuperaç', 'ão'])
    const first = size(tree)
    expect(first).toBeLessThan(16 * (9 / 11))
    expect(first).toBeGreaterThan(16 / 3.12)
    // The line grows and shrinks with its type.
    expect(StyleSheet.flatten(tree.root.findByType(NativeText).props.style).lineHeight).toBeCloseTo((22 * first) / 16)
    // A cap alone would draw small glyphs in the box measured for large ones, since the measure cache
    // does not tell layouts apart by it, so none is set.
    expect(cap(tree)).toBeUndefined()
    // Laid out whole at the new size, it stays there.
    laidOut(tree, ['recuperação'])
    expect(size(tree)).toBe(first)
    for (let i = 0; i < 20; i += 1) {
      laidOut(tree, ['r', 'ecuperação'])
    }
    expect(size(tree)).toBeCloseTo(16 / 3.12)
  })

  it('shrinks a label drawn in capitals, whose lines come back in capitals', () => {
    setWindow({ fontScale: 3.12 })
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <SectionLabel>Comprovantes</SectionLabel>
        </FontScaleProvider>,
      )
    })
    const own = size(tree)
    laidOut(tree, ['COMPROVANT', 'ES'])
    expect(size(tree)).toBeCloseTo(own * (10 / 12) * 0.95)
    laidOut(tree, ['COMPROVANTES'])
    expect(size(tree)).toBeCloseTo(own * (10 / 12) * 0.95)
  })

  it('goes under the default size only where it is let to, and only once the default size broke too', () => {
    setWindow({ fontScale: 3.12 })
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Text wholeWords leastScale={0.75} style={{ fontSize: 16 }}>
            Semua
          </Text>
        </FontScaleProvider>,
      )
    })
    laidOut(tree, ['S', 'emua'])
    expect(size(tree)).toBeCloseTo(16 / 3.12)
    laidOut(tree, ['Semu', 'a'])
    expect(size(tree)).toBeCloseTo((16 / 3.12) * 0.8 * 0.95)
    laidOut(tree, ['S', 'emua'])
    expect(size(tree)).toBeCloseTo((16 / 3.12) * 0.75)
    laidOut(tree, ['S', 'emua'])
    expect(size(tree)).toBeCloseTo((16 / 3.12) * 0.75)
  })

  it('keeps Korean words whole on iOS, which breaks between syllables on its own', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Text wholeWords>복구 문구를 적어두세요</Text>)
    })
    expect(tree.root.findByType(NativeText).props.lineBreakStrategyIOS).toBe('hangul-word')
  })

  function title(text: string): ReactTestRenderer.ReactTestRenderer {
    let tree!: ReactTestRenderer.ReactTestRenderer
    setWindow({ fontScale: 3.571 })
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Text wholeWords unspacedWraps style={{ fontSize: 24 }}>
            {text}
          </Text>
        </FontScaleProvider>,
      )
    })
    return tree
  }

  it('shrinks a Korean title broken inside a word on iOS, which can keep the word', () => {
    const tree = title('로그인되었습니다')
    laidOut(tree, ['로그인되', '었습니다'])
    expect(size(tree)).toBeCloseTo(24 * 0.5 * 0.95)
  })

  it('leaves a Korean title at the system size on Android, which breaks it at any size', () => {
    const android = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const tree = title('로그인되었습니다')
      laidOut(tree, ['로그인되', '었습니다'])
      expect(size(tree)).toBe(24)
    } finally {
      android.restore()
    }
  })

  it('leaves a Japanese title at the system size, since it wraps between any two characters', () => {
    const tree = title('開くウォレットを選択')
    laidOut(tree, ['開くウォ', 'レットを選択'])
    expect(size(tree)).toBe(24)
  })

  it('leaves a text that wraps between words at the system size', () => {
    setWindow({ fontScale: 3.12 })
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Text wholeWords style={{ fontSize: 16 }}>
            Frase de recuperação
          </Text>
        </FontScaleProvider>,
      )
    })
    laidOut(tree, ['Frase de ', 'recuperação'])
    expect(size(tree)).toBe(16)
  })

  it('starts again at the new size when the text size changes', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    setWindow({ fontScale: 3.12 })
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Text wholeWords style={{ fontSize: 16 }}>
            recuperação
          </Text>
        </FontScaleProvider>,
      )
    })
    laidOut(tree, ['recuperaç', 'ão'])
    expect(size(tree)).toBeLessThan(16)
    setWindow({ fontScale: 2 })
    expect(size(tree)).toBe(16)
  })

  // A fold reaches the window, a Modal's own window and the padding worked out from the width in separate
  // passes, so a word can break in a strip that is gone an instant later.
  describe('in a window that changes width', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer

    beforeEach(() => {
      jest.useFakeTimers()
      setWindow({ width: 411, fontScale: 1.4 })
      ReactTestRenderer.act(() => {
        tree = ReactTestRenderer.create(
          <FontScaleProvider>
            <Text wholeWords style={{ fontSize: 16 }}>
              recuperação
            </Text>
          </FontScaleProvider>,
        )
      })
    })

    afterEach(() => {
      ReactTestRenderer.act(() => tree.unmount())
      jest.useRealTimers()
    })

    const pass = (ms: number) => ReactTestRenderer.act(() => jest.advanceTimersByTime(ms))

    it('starts over once for the new width and once more when it has settled', () => {
      laidOut(tree, ['recuperaç', 'ão'])
      expect(size(tree)).toBeLessThan(16)
      setWindow({ width: 800 })
      expect(size(tree)).toBe(16)

      laidOut(tree, ['recuperaç', 'ão'])
      expect(size(tree)).toBeLessThan(16)
      pass(499)
      expect(size(tree)).toBeLessThan(16)
      pass(1)
      expect(size(tree)).toBe(16)
    })

    it('waits for the last of several widths, then keeps what it finds', () => {
      setWindow({ width: 600 })
      pass(300)
      setWindow({ width: 800 })
      laidOut(tree, ['recuperaç', 'ão'])
      pass(300)
      expect(size(tree)).toBeLessThan(16)
      pass(200)
      expect(size(tree)).toBe(16)

      laidOut(tree, ['recuperaç', 'ão'])
      const found = size(tree)
      pass(10_000)
      expect(size(tree)).toBe(found)
      expect(found).toBeLessThan(16)
    })

    // A text mounted again takes a screen reader's focus with it. One that came down is, since a layout of
    // the old width still on its way would otherwise be read as one of the new.
    it('is mounted again only if it had come down', () => {
      const whole = mountCounter()
      const broken = mountCounter()
      ReactTestRenderer.act(() => {
        tree.update(
          <FontScaleProvider>
            <Text ref={whole.ref} wholeWords style={{ fontSize: 16 }}>
              Carteira
            </Text>
            <Text ref={broken.ref} wholeWords style={{ fontSize: 16 }}>
              recuperação
            </Text>
          </FontScaleProvider>,
        )
      })
      const second = () => tree.root.findAllByType(NativeText)[1]!
      const comesDown = () =>
        second().props.onTextLayout({ nativeEvent: { lines: [{ text: 'recuperaç' }, { text: 'ão' }] } })
      const drawnAt = () => StyleSheet.flatten(second().props.style).fontSize
      ReactTestRenderer.act(comesDown)
      expect(drawnAt()).toBeLessThan(16)
      const before = [whole.mounts(), broken.mounts()] as const
      setWindow({ width: 800 })
      expect([whole.mounts(), broken.mounts()]).toEqual([before[0], before[1] + 1])
      expect(drawnAt()).toBe(16)

      // Broken in the same turn as the settled round: drawn as it was, and only a new mount is laid out again.
      ReactTestRenderer.act(() => {
        comesDown()
        jest.advanceTimersByTime(500)
      })
      expect([whole.mounts(), broken.mounts()]).toEqual([before[0], before[1] + 2])
      expect(drawnAt()).toBe(16)
      pass(10_000)
      expect(broken.mounts()).toBe(before[1] + 2)
    })

    it('is left alone by a window that changes height, and by one that never changed', () => {
      laidOut(tree, ['recuperaç', 'ão'])
      const found = size(tree)
      pass(10_000)
      setWindow({ height: 500 })
      pass(10_000)
      expect(size(tree)).toBe(found)
    })
  })

  describe('drawn again while it is on screen', () => {
    // The sizes the label was drawn at, one per commit, so a size shown for a single frame is seen.
    let commits: number[] = []
    let tree!: ReactTestRenderer.ReactTestRenderer
    const ref = mountCounter()

    type Label = { text: string; fontSize?: number; cap?: number }
    function show({ text, fontSize = 16, cap: multiplier }: Label): void {
      const label = (
        <FontScaleProvider>
          <Profiler id="label" onRender={() => commits.push(size(tree))}>
            <Text ref={ref.ref} wholeWords maxFontSizeMultiplier={multiplier} style={[{ fontSize }, { opacity: 1 }]}>
              {text}
            </Text>
          </Profiler>
        </FontScaleProvider>
      )
      ReactTestRenderer.act(() => {
        tree.update(label)
      })
    }

    beforeEach(() => {
      setWindow({ fontScale: 3.12 })
      ReactTestRenderer.act(() => {
        tree = ReactTestRenderer.create(<FontScaleProvider>{null}</FontScaleProvider>)
      })
      show({ text: 'recuperação' })
      laidOut(tree, ['recuperaç', 'ão'])
      expect(size(tree)).toBeCloseTo(16 * (9 / 11) * 0.95)
      commits = []
    })

    it('starts over from the full size when its words change, in the one commit that brings them', () => {
      const mounted = ref.mounts()
      show({ text: 'Carteira' })
      expect(commits).toEqual([16])
      // A layout of the words that left says nothing of the ones on screen.
      laidOut(tree, ['recuperaç', 'ão'])
      expect(size(tree)).toBe(16)
      // The new words are measured from the full size, by their own break.
      laidOut(tree, ['Cartei', 'ra'])
      expect(size(tree)).toBeCloseTo(16 * (6 / 8) * 0.95)
      // Back to the words it began with, as a language changed twice brings them.
      show({ text: 'recuperação' })
      expect(size(tree)).toBe(16)
      expect(ref.mounts()).toBe(mounted)
    })

    it('keeps its size through any number of renders that change neither its words nor its size', () => {
      const shrunk = size(tree)
      for (let i = 0; i < 30; i += 1) {
        show({ text: 'recuperação' })
      }
      expect(commits).toEqual(Array(30).fill(shrunk))
    })

    it('keeps its size through words that still hold the one it came down for', () => {
      const shrunk = size(tree)
      show({ text: 'Sua recuperação' })
      expect(commits).toEqual([shrunk])
      // A wider word beside it brings the size further down, from where it is.
      laidOut(tree, ['Sua ', 'recuperaç', 'ão'])
      expect(size(tree)).toBeCloseTo(shrunk * (9 / 11) * 0.95)
    })

    it('starts over when the size it is drawn from changes under the same words', () => {
      show({ text: 'recuperação', fontSize: 24 })
      expect(commits).toEqual([24])
    })

    it('starts over when its cap changes, as a control with one segment more or less brings', () => {
      show({ text: 'recuperação', cap: 2 })
      expect(commits).toEqual([16])
      laidOut(tree, ['recuperaç', 'ão'])
      expect(size(tree)).toBeCloseTo(16 * (9 / 11) * 0.95)
      commits = []
      show({ text: 'recuperação' })
      expect(commits).toEqual([16])
    })
  })

  describe('drawn at a size it shares with other labels', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    const onFit = jest.fn<void, [number]>()
    const ref = mountCounter()

    function show(fitAt?: number): void {
      const label = (
        <FontScaleProvider>
          <Text ref={ref.ref} wholeWords leastScale={0.7} onFit={onFit} fitAt={fitAt} style={{ fontSize: 16, lineHeight: 20 }}>
            recuperação
          </Text>
        </FontScaleProvider>
      )
      ReactTestRenderer.act(() => {
        if (tree) {
          tree.update(label)
        } else {
          tree = ReactTestRenderer.create(label)
        }
      })
    }

    beforeEach(() => {
      setWindow({ fontScale: 3 })
      tree = undefined as unknown as ReactTestRenderer.ReactTestRenderer
      onFit.mockClear()
      show()
    })

    it('names the multiplier it came down to, and nothing while its words are whole', () => {
      laidOut(tree, ['recuperação'])
      expect(onFit).not.toHaveBeenCalled()
      laidOut(tree, ['recuperaç', 'ão'])
      expect(onFit).toHaveBeenCalledTimes(1)
      expect(onFit.mock.calls[0]![0]).toBeCloseTo(3 * (9 / 11) * 0.95)
      // At the least it may be drawn at there is nothing further down to name.
      laidOut(tree, ['r', 'ecuperação'])
      laidOut(tree, ['r', 'ecuperação'])
      expect(onFit.mock.calls.map(([to]) => to).slice(1)).toEqual([1, 0.7])
      laidOut(tree, ['r', 'ecuperação'])
      expect(onFit).toHaveBeenCalledTimes(3)
    })

    it('is drawn no larger than the size handed to it, by its size and never by its cap', () => {
      show(1.5)
      expect(size(tree)).toBeCloseTo(8)
      expect(StyleSheet.flatten(tree.root.findByType(NativeText).props.style).lineHeight).toBeCloseTo(10)
      expect(cap(tree)).toBeUndefined()
      // Its own word, broken at that size, brings it down from there.
      laidOut(tree, ['recuperaç', 'ão'])
      expect(onFit.mock.calls[0]![0]).toBeCloseTo(1.5 * (9 / 11) * 0.95)
      // A size above the one it came down to does not bring it back up.
      show(2)
      expect(size(tree)).toBeCloseTo(8 * (9 / 11) * 0.95)
    })

    it('is a new text at each size handed to it, so a layout on its way never counts for another', () => {
      const mounted = ref.mounts()
      show(1.5)
      expect(ref.mounts()).toBe(mounted + 1)
      show(1.5)
      expect(ref.mounts()).toBe(mounted + 1)
    })
  })

  // Lays a title of one word out in a line of `room` points, its letters taken as of one width, until
  // it stops asking for a smaller size. Answers the share of the default size it ends at.
  function settledShare(word: string, natural: number, room: number): number {
    let tree!: ReactTestRenderer.ReactTestRenderer
    setWindow({ fontScale: 1 })
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <ScreenTitle title={word} />
        </FontScaleProvider>,
      )
    })
    const full = size(tree)
    for (let i = 0; i < 10; i += 1) {
      const fits = Math.floor((word.length * room) / ((natural * size(tree)) / full))
      laidOut(tree, fits >= word.length ? [word] : [word.slice(0, fits), word.slice(fits)])
    }
    return size(tree) / full
  }

  it('gives a title the room its widest word needs on a 320pt window, and stops there', () => {
    // 297.2pt is the German word at the default size, and 224pt what the back button leaves of 320.
    const word = 'Wiederherstellungsphrase'
    expect(de.settings.recoveryPhrase).toBe(word)
    const share = settledShare(word, 297.2, 224)
    expect(share).toBeCloseTo((18 / 24) * 0.95)
    expect(297.2 * share).toBeLessThan(224)
  })

  it('never takes a title under seven tenths of the default size, whatever the word', () => {
    expect(settledShare('Wiederherstellungsphrase', 297.2, 150)).toBeCloseTo(0.7)
  })
})
