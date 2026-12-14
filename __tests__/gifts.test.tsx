import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Linking, Text } from 'react-native'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import i18n from '../src/i18n'
import { ErrorBox } from '../src/components/ErrorBox'
import { GiftsSheet } from '../src/components/GiftsSheet'
import { GradientButton } from '../src/components/GradientButton'
import { GIFTS_SUPPORT, GIFTS_URL } from '../src/wallet/gifts'

// Version 1 of gift cards: a row on Android that opens Bitrefill's own site, whose Lightning invoice
// comes back to Send's review through the lightning: link. The row per platform is in
// drawerContent.test.tsx; the invoice reaching the review unpaid is in sendReviewFlow.test.tsx.

// The URL as written, rather than the constant, so a parameter added anywhere on its way fails here.
const STORE = 'https://www.bitrefill.com/'

describe('the store opens at its own front page', () => {
  test('with no query and no fragment, so nothing attributes the visit to Voltz', () => {
    const url = new URL(GIFTS_URL)
    expect(url.protocol).toBe('https:')
    expect(url.hostname).toBe('www.bitrefill.com')
    expect(url.pathname).toBe('/')
    expect(url.search).toBe('')
    expect(url.hash).toBe('')
    expect(url.username + url.password).toBe('')
    expect(GIFTS_URL).toBe(STORE)
  })
})

describe('the sheet before the store', () => {
  let openURL: jest.SpyInstance
  let tree: ReactTestRenderer.ReactTestRenderer | null = null

  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  })

  afterEach(() => {
    openURL.mockRestore()
    ReactTestRenderer.act(() => tree?.unmount())
    tree = null
  })

  async function render(onClose = jest.fn()): Promise<ReactTestRenderer.ReactTestRenderer> {
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<GiftsSheet visible onClose={onClose} />)
    })
    return tree!
  }

  const button = (t: ReactTestRenderer.ReactTestRenderer, key: string) =>
    t.root.findAllByType(GradientButton).find(node => node.props.label === i18n.t(key))!

  async function press(t: ReactTestRenderer.ReactTestRenderer, key: string): Promise<void> {
    await ReactTestRenderer.act(async () => {
      await button(t, key).props.onPress()
    })
  }

  const texts = (t: ReactTestRenderer.ReactTestRenderer) =>
    t.root.findAllByType(Text).flatMap(node => {
      const children = node.props.children
      return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
    })

  test('says whose store it is, that Voltz earns nothing, and where a refund is asked, before any press', async () => {
    const t = await render()
    expect(texts(t)).toEqual(
      expect.arrayContaining([
        i18n.t('gifts.title'),
        i18n.t('gifts.body'),
        i18n.t('gifts.refund', { support: GIFTS_SUPPORT }),
      ]),
    )
    expect(i18n.t('gifts.refund', { support: GIFTS_SUPPORT })).toContain('support@bitrefill.com')
    expect(openURL).not.toHaveBeenCalled()
  })

  test('Continue opens the store in the browser, once, and closes the sheet', async () => {
    const onClose = jest.fn()
    const t = await render(onClose)
    await press(t, 'gifts.continue')
    expect(openURL.mock.calls).toEqual([[STORE]])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('a second press while the browser is being asked opens nothing more', async () => {
    let answer!: (value: true) => void
    openURL.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const onClose = jest.fn()
    const t = await render(onClose)
    const continueButton = button(t, 'gifts.continue')
    await ReactTestRenderer.act(async () => {
      continueButton.props.onPress()
      continueButton.props.onPress()
    })
    await ReactTestRenderer.act(async () => answer(true))
    expect(openURL).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('a browser that cannot open keeps the sheet, says so, and the next Continue clears it', async () => {
    openURL.mockRejectedValueOnce(new Error('No Activity found to handle Intent'))
    const onClose = jest.fn()
    const t = await render(onClose)
    await press(t, 'gifts.continue')
    expect(onClose).not.toHaveBeenCalled()
    expect(t.root.findByType(ErrorBox).props.message).toBe(i18n.t('gifts.failed'))

    await press(t, 'gifts.continue')
    expect(openURL).toHaveBeenCalledTimes(2)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(t.root.findByType(ErrorBox).props.message).toBeNull()
  })

  test('a failure that lands after the sheet closed is gone when it opens again', async () => {
    let fail!: (error: Error) => void
    openURL.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    const onClose = jest.fn()
    const t = await render(onClose)
    await ReactTestRenderer.act(async () => {
      button(t, 'gifts.continue').props.onPress()
    })
    await ReactTestRenderer.act(async () => {
      t.update(<GiftsSheet visible={false} onClose={onClose} />)
    })
    await ReactTestRenderer.act(async () => fail(new Error('No Activity found to handle Intent')))

    await ReactTestRenderer.act(async () => {
      t.update(<GiftsSheet visible onClose={onClose} />)
    })
    expect(t.root.findByType(ErrorBox).props.message).toBeNull()
  })

  test('a failure from an earlier opening that lands after the sheet opened again never shows', async () => {
    let fail!: (error: Error) => void
    openURL.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    const onClose = jest.fn()
    const t = await render(onClose)
    await ReactTestRenderer.act(async () => {
      button(t, 'gifts.continue').props.onPress()
    })
    await ReactTestRenderer.act(async () => {
      t.update(<GiftsSheet visible={false} onClose={onClose} />)
    })
    await ReactTestRenderer.act(async () => {
      t.update(<GiftsSheet visible onClose={onClose} />)
    })
    await ReactTestRenderer.act(async () => fail(new Error('No Activity found to handle Intent')))

    expect(t.root.findByType(ErrorBox).props.message).toBeNull()
  })

  test('Cancel closes without opening anything', async () => {
    const onClose = jest.fn()
    const t = await render(onClose)
    await press(t, 'common.cancel')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(openURL).not.toHaveBeenCalled()
  })

  // The app sees only the invoice it pays, never the order, so no line of it speaks of a delivery.
  test('no line of it says an order was delivered', () => {
    for (const code of Object.keys(i18n.options.resources ?? {})) {
      const gifts = (i18n.getResourceBundle(code, 'translation') as { gifts?: Record<string, string> }).gifts
      expect(gifts && Object.keys(gifts).sort()).toEqual(['body', 'continue', 'failed', 'refund', 'row', 'title'])
    }
    // The verb sweep reads English only, so en-GB runs it too. The other 22 languages' lines were read
    // by hand against the same three claims (delivered, redeemed, received); the key list above is
    // what holds them to saying nothing more than the six lines.
    for (const code of ['en-US', 'en-GB']) {
      const english = i18n.getResourceBundle(code, 'translation').gifts as Record<string, string>
      expect(Object.values(english).filter(line => /deliver|redeem|received/i.test(line))).toEqual([])
    }
  })
})

// Read from the sources, so a second way to the store, a parameter on its URL, or a store, a file or a
// payment reached from this path fails here.
describe('the way to the store, read from src', () => {
  const ROOT = join(__dirname, '..')
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        return sources(path)
      }
      return /\.(ts|tsx|js)$/.test(name) ? [path] : []
    })
  }
  const files = [...sources(join(ROOT, 'src')), join(ROOT, 'App.tsx'), join(ROOT, 'index.js')].map(path => ({
    file: relative(ROOT, path),
    text: readFileSync(path, 'utf8'),
  }))
  const naming = (pattern: RegExp): string[] =>
    files
      .filter(({ text }) => pattern.test(text))
      .map(({ file }) => file)
      .sort()
  const imports = (file: string): string[] =>
    [...files.find(f => f.file === file)!.text.matchAll(/from '([^']+)'/g)].map(m => m[1]).sort()

  test('the store has one address, one opener and one way in, the drawer', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(naming(/bitrefill\.com/i)).toEqual(['src/wallet/gifts.ts'])
    expect(naming(/\bGIFTS_URL\b/)).toEqual(['src/components/GiftsSheet.tsx', 'src/wallet/gifts.ts'])
    expect(naming(/\bGiftsSheet\b/)).toEqual(['src/components/GiftsSheet.tsx', 'src/navigation/DrawerContent.tsx'])
    expect(naming(/\bgiftsOffered\b/)).toEqual(['src/navigation/DrawerContent.tsx', 'src/wallet/gifts.ts'])
  })

  test('nothing on the way pays, stores or reads a wallet: the payment is Send, from the link', () => {
    expect(imports('src/wallet/gifts.ts')).toEqual(['react-native'])
    expect(imports('src/components/GiftsSheet.tsx')).toEqual([
      '../theme',
      '../wallet/gifts',
      './ErrorBox',
      './GradientButton',
      './Notice',
      './Sheet',
      './Txt',
      'react',
      'react-i18next',
      'react-native',
    ])
  })
})
