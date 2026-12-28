import React from 'react'
import fs from 'fs'
import path from 'path'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, PixelRatio, Platform, Share } from 'react-native'
import RNFS from 'react-native-fs'
import { create } from 'qrcode'
import Svg from 'react-native-svg'
import i18n from '../src/i18n'
import { AddressCard } from '../src/components/AddressCard'
import { AddressShareSheet } from '../src/components/AddressShareSheet'
import { GradientButton } from '../src/components/GradientButton'
import {
  CARD_DIR,
  shareCsvFile,
  sharePdfFile,
  CARD_PREFIX,
  RECEIPT_PREFIX,
  CARD_SIZE,
  cardAddressFontSize,
  cardExportSize,
  cardQrPath,
  openShareFolder,
  shareAddressText,
  shareCardImage,
} from '../src/wallet/addressCard'

// The card a lightning address is shared as: its code is the screen's code for the same text, and its
// PNG lives in the app's cache alone and leaves only through the system share sheet.

jest.mock('../specs/NativeVoltzShare')

const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as {
  shareSheet: {
    shared: () => { path: string; text: string; title: string; content: string }[]
    rejects: (message: string) => void
    reset: () => void
  }
}

const LNURL =
  'lnurl1dp68gurn8ghj7ampd3kx2ar0veekzar0wd5xjtnrdakj7tnhv4kxctttdehhwm30d3h82unvwqhkx6rfvdjx2ctvxyk'
const ADDRESS = 'satoshi@usevoltz.app'
const PNG = 'iVBORw0KGgo='

// The dark cells a path draws, read back from its squares, as "row,col".
function cellsOf(d: string, side: number, count: number): Set<string> {
  const cell = side / count
  const cells = new Set<string>()
  for (const [, x, y] of d.matchAll(/M([\d.e-]+) ([\d.e-]+)h/g)) {
    cells.add(`${Math.round(Number(y) / cell)},${Math.round(Number(x) / cell)}`)
  }
  return cells
}

// The dark cells of the symbol react-native-qrcode-svg builds for `value` at its default level.
function symbolCells(value: string, level: 'L' | 'M'): { cells: Set<string>; count: number } {
  const modules = create(value, { errorCorrectionLevel: level }).modules
  const cells = new Set<string>()
  for (let row = 0; row < modules.size; row += 1) {
    for (let col = 0; col < modules.size; col += 1) {
      if (modules.get(row, col)) {
        cells.add(`${row},${col}`)
      }
    }
  }
  return { cells, count: modules.size }
}

const originalOs = Platform.OS
const onAndroid = () =>
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  shareSheet.reset()
})

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true })
  jest.restoreAllMocks()
})

describe('the code on the card', () => {
  test('draws exactly the modules of the symbol the screen draws for the same text', () => {
    const { cells, count } = symbolCells(LNURL, 'M')
    expect(cellsOf(cardQrPath(LNURL, 480), 480, count)).toEqual(cells)
  })

  test('is not the symbol of another level, which would be another code for the same text', () => {
    const atM = symbolCells(LNURL, 'M')
    const atL = symbolCells(LNURL, 'L')
    expect(cellsOf(cardQrPath(LNURL, 480), 480, atM.count)).not.toEqual(atL.cells)
  })

  test('changes with the text it encodes', () => {
    expect(cardQrPath(`${LNURL}x`, 480)).not.toBe(cardQrPath(LNURL, 480))
  })

  // The screen's QRCode is given no level, so the library's default is the level of the app's code. A
  // library update that moved it would leave the card on another symbol than the screen.
  test('the screen code is drawn at react-native-qrcode-svg default level, which is the level the card uses', () => {
    const lib = fs.readFileSync(
      path.join(__dirname, '..', 'node_modules', 'react-native-qrcode-svg', 'src', 'index.js'),
      'utf8',
    )
    expect(lib).toMatch(/ecl = "M"/)
    const screen = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'screens', 'LnAddressScreen.tsx'),
      'utf8',
    )
    expect(screen).toMatch(/<QRCode value=\{qrText\(lnAddr\.lnurl\)\} size=\{QR_SIZE\} \/>/)
  })

  test('the drawn card carries the code of the text it is given and the address in type', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <AddressCard
          address={ADDRESS}
          qrValue={LNURL}
          invite="Pay me in bitcoin"
          size={300}
          label="card"
        />,
      )
    })
    const [qr] = tree.root.findAll(
      node => node.props.testID === 'address-card-qr' && typeof node.props.d === 'string',
    )
    const d: string = qr.props.d
    const { cells, count } = symbolCells(LNURL, 'M')
    // The first cell is the top left finder's corner, always dark, and gives the cell's side.
    const cell = Number(/^M0 0h([\d.e-]+)/.exec(d)?.[1])
    expect(cellsOf(d, cell * count, count)).toEqual(cells)
    const texts = JSON.stringify(tree.toJSON())
    expect(texts).toContain(ADDRESS)
    expect(texts).toContain('Pay me in bitcoin')
    ReactTestRenderer.act(() => tree.unmount())
  })
})

describe('the address in type', () => {
  test('fills the width for a long address and stops at the ceiling for a short one', () => {
    expect(cardAddressFontSize('a@b.co', 888, 72)).toBe(72)
    const long = `${'n'.repeat(40)}@usevoltz.app`
    const size = cardAddressFontSize(long, 888, 72)
    expect(size).toBeLessThan(72)
    expect(size * 0.6 * long.length).toBeLessThanOrEqual(888)
  })
})

describe('the PNG', () => {
  test('is drawn at the card side in pixels on both platforms', () => {
    jest.spyOn(PixelRatio, 'get').mockReturnValue(3)
    expect(cardExportSize()).toEqual({ width: CARD_SIZE / 3, height: CARD_SIZE / 3 })
    onAndroid()
    expect(cardExportSize()).toEqual({ width: CARD_SIZE, height: CARD_SIZE })
  })

  const cards = async (): Promise<string[]> =>
    (await RNFS.readDir(CARD_DIR).catch(() => [])).filter(file => file.name.startsWith(CARD_PREFIX)).map(file => file.path)

  test('lives in the app cache, never in Documents or a public folder', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    onAndroid()
    await shareCardImage(PNG, ADDRESS, 'title')
    const [file] = await cards()
    expect(file.startsWith(`${RNFS.CachesDirectoryPath}/share/`)).toBe(true)
    expect(file.startsWith(RNFS.DocumentDirectoryPath)).toBe(false)
  })

  test('on iOS goes to the share sheet as a file URL with the text, and is removed once the sheet closes', async () => {
    const isFile = (RNFS as unknown as { __isFile: (p: string) => boolean }).__isFile
    let presentAtShare = false
    let sent = ''
    const share = jest.spyOn(Share, 'share').mockImplementation(async content => {
      sent = (content as { url: string }).url.replace('file://', '')
      presentAtShare = isFile(sent)
      return { action: 'sharedAction' } as never
    })
    await shareCardImage(PNG, `Pay me in bitcoin at ${ADDRESS}`, 'Share your address')
    expect(share).toHaveBeenCalledWith(
      { url: `file://${sent}`, message: `Pay me in bitcoin at ${ADDRESS}` },
      { subject: 'Share your address' },
    )
    expect(sent.startsWith(`${CARD_DIR}/${CARD_PREFIX}`)).toBe(true)
    expect(presentAtShare).toBe(true)
    expect(isFile(sent)).toBe(false)
  })

  test('on iOS a sheet that fails still leaves no file, and the failure reaches the caller', async () => {
    jest.spyOn(Share, 'share').mockRejectedValue(new Error('no presenter'))
    await expect(shareCardImage(PNG, ADDRESS, 'title')).rejects.toThrow('no presenter')
    expect(await cards()).toEqual([])
  })

  // iOS leaves Share.share pending when an activity is picked and then cancelled.
  describe('on iOS a sheet that never settles', () => {
    let listeners: ((state: string) => void)[]
    beforeEach(() => {
      listeners = []
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
        listeners.push(cb)
        return { remove: () => (listeners = listeners.filter(l => l !== cb)) }
      }) as never)
    })
    const appStates = (...states: string[]): void => states.forEach(state => listeners.slice().forEach(l => l(state)))

    test('ends once the app comes back to the front, and keeps its file for the next share to prune', async () => {
      jest.spyOn(Share, 'share').mockReturnValue(new Promise(() => undefined))
      let done = false
      const sent = shareCardImage(PNG, ADDRESS, 'title').then(() => (done = true))
      await ReactTestRenderer.act(async () => {
        await Promise.resolve()
      })
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(done).toBe(false)

      appStates('inactive')
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(done).toBe(false)

      appStates('active')
      await sent
      expect(done).toBe(true)
      expect(await cards()).toHaveLength(1)
      expect(listeners).toEqual([])
    })

    test('ends the text share the same way', async () => {
      jest.spyOn(Share, 'share').mockReturnValue(new Promise(() => undefined))
      const sent = shareAddressText(ADDRESS)
      await new Promise(resolve => setTimeout(resolve, 0))
      appStates('background', 'active')
      await expect(sent).resolves.toBeUndefined()
    })

    test('does not end on an active that was never left', async () => {
      jest.spyOn(Share, 'share').mockReturnValue(new Promise(() => undefined))
      let done = false
      shareAddressText(ADDRESS).then(() => (done = true))
      await new Promise(resolve => setTimeout(resolve, 0))
      appStates('active')
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(done).toBe(false)
    })
  })

  test('on Android goes to the native share by its cache path, and stays for the app that reads it later', async () => {
    onAndroid()
    const share = jest.spyOn(Share, 'share')
    await shareCardImage(PNG, `Pay me in bitcoin at ${ADDRESS}`, 'Share your address')
    const [file] = await cards()
    expect(shareSheet.shared()).toEqual([
      {
        path: file,
        mime: 'image/png',
        text: `Pay me in bitcoin at ${ADDRESS}`,
        title: 'Share your address',
        content: PNG,
      },
    ])
    expect(share).not.toHaveBeenCalled()
    const isFile = (RNFS as unknown as { __isFile: (p: string) => boolean }).__isFile
    expect(isFile(file)).toBe(true)
  })

  test('on Android each share has a file and a URI of its own, and the earlier ones are removed', async () => {
    onAndroid()
    await shareCardImage(PNG, ADDRESS, 'title')
    await shareCardImage('AAAA', ADDRESS, 'title')
    const [first, second] = shareSheet.shared().map(entry => entry.path)
    expect(second).not.toBe(first)
    expect(await cards()).toEqual([second])
    expect(await RNFS.readFile(second)).toBe('AAAA')
  })

  test('a receipt shares from the same folder, and each share removes the image the other kind left', async () => {
    onAndroid()
    await shareCardImage(PNG, ADDRESS, 'title')
    await shareCardImage('AAAA', 'receipt', 'title', RECEIPT_PREFIX)
    const [card, receipt] = shareSheet.shared().map(entry => entry.path)
    expect(receipt.startsWith(`${CARD_DIR}/${RECEIPT_PREFIX}`)).toBe(true)
    expect(await RNFS.exists(card)).toBe(false)
    await shareCardImage(PNG, ADDRESS, 'title')
    expect(await RNFS.exists(receipt)).toBe(false)
  })

  test('removes nothing but its own cards', async () => {
    onAndroid()
    await RNFS.mkdir(CARD_DIR)
    await RNFS.writeFile(`${CARD_DIR}/other.txt`, 'x', 'utf8')
    await shareCardImage(PNG, ADDRESS, 'title')
    expect(await RNFS.exists(`${CARD_DIR}/other.txt`)).toBe(true)
  })

  test('on Android a refused share reaches the caller', async () => {
    onAndroid()
    shareSheet.rejects('E_FAILED')
    await expect(shareCardImage(PNG, ADDRESS, 'title')).rejects.toThrow('E_FAILED')
  })

  test('calls no network on the way out', async () => {
    const fetched = jest.fn()
    const realFetch = global.fetch
    global.fetch = fetched as never
    try {
      jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
      await shareCardImage(PNG, ADDRESS, 'title')
      await shareAddressText(ADDRESS)
      onAndroid()
      await shareCardImage(PNG, ADDRESS, 'title')
    } finally {
      global.fetch = realFetch
    }
    expect(fetched).not.toHaveBeenCalled()
  })
})

describe('the history CSV', () => {
  const CSV = 'Date,Sent Amount\r\n2026-12-07 12:34:56,0.00021000\r\n'
  const NAME = 'voltz-history-2026-12-07.csv'
  const isFile = (RNFS as unknown as { __isFile: (p: string) => boolean }).__isFile

  test('on Android goes as text/csv under its own name in a folder of its own, with no message', async () => {
    onAndroid()
    await shareCsvFile(CSV, NAME, 'Export history')
    const [sent] = shareSheet.shared()
    expect(sent).toMatchObject({ mime: 'text/csv', text: '', title: 'Export history', content: CSV })
    expect(sent.path).toMatch(new RegExp(`^${CARD_DIR}/\\d+-\\d+/${NAME}$`))
  })

  test('each share has a folder of its own, and the next share of any kind removes the earlier ones', async () => {
    onAndroid()
    await shareCsvFile(CSV, NAME, 'Export history')
    await shareCsvFile(CSV, NAME, 'Export history')
    const [first, second] = shareSheet.shared().map(entry => entry.path)
    expect(second).not.toBe(first)
    expect(isFile(first)).toBe(false)
    expect(isFile(second)).toBe(true)
    await shareCardImage(PNG, ADDRESS, 'title')
    expect(isFile(second)).toBe(false)
    const folder = second.slice(0, second.lastIndexOf('/'))
    expect((await RNFS.readDir(CARD_DIR)).map(entry => entry.path)).not.toContain(folder)
  })

  test('on iOS goes to the share sheet as a file URL alone, and its folder goes once the sheet closes', async () => {
    let sent = ''
    let presentAtShare = false
    const share = jest.spyOn(Share, 'share').mockImplementation(async content => {
      sent = (content as { url: string }).url.replace('file://', '')
      presentAtShare = isFile(sent)
      return { action: 'sharedAction' } as never
    })
    await shareCsvFile(CSV, NAME, 'Export history')
    expect(share).toHaveBeenCalledWith({ url: `file://${sent}` }, { subject: 'Export history' })
    expect(sent.endsWith(`/${NAME}`)).toBe(true)
    expect(presentAtShare).toBe(true)
    expect(isFile(sent)).toBe(false)
    expect(await RNFS.readDir(CARD_DIR)).toEqual([])
  })

  test('a refused share reaches the caller', async () => {
    onAndroid()
    shareSheet.rejects('E_FAILED')
    await expect(shareCsvFile(CSV, NAME, 'Export history')).rejects.toThrow('E_FAILED')
  })
})

describe("a receipt's PDF", () => {
  const NAME = 'voltz-receipt-2026-12-21.pdf'
  const TEXT = 'Payment receipt\n21 sats'
  const isFile = (RNFS as unknown as { __isFile: (p: string) => boolean }).__isFile
  const written = async (): Promise<string> => {
    const file = `${await openShareFolder()}/${NAME}`
    await RNFS.writeFile(file, '%PDF', 'utf8')
    return file
  }

  test('on Android goes as application/pdf under its own name, with its text and the subject of a mail', async () => {
    onAndroid()
    const file = await written()
    expect(file).toMatch(new RegExp(`^${CARD_DIR}/\\d+-\\d+/${NAME}$`))
    await sharePdfFile(file, TEXT, 'Share receipt', 'Payment receipt')
    expect(shareSheet.shared()).toEqual([
      {
        path: file,
        mime: 'application/pdf',
        text: TEXT,
        title: 'Share receipt',
        subject: 'Payment receipt',
        content: '%PDF',
      },
    ])
    expect(isFile(file)).toBe(true)
  })

  test('goes with the next share of any kind, as the image does', async () => {
    onAndroid()
    const file = await written()
    await sharePdfFile(file, TEXT, 'Share receipt', 'Payment receipt')
    await shareCardImage(PNG, ADDRESS, 'title')
    expect(isFile(file)).toBe(false)
  })

  test('on iOS goes as a file URL with the text and the subject, and goes once the sheet closes', async () => {
    const file = await written()
    let presentAtShare = false
    const share = jest.spyOn(Share, 'share').mockImplementation(async () => {
      presentAtShare = isFile(file)
      return { action: 'sharedAction' } as never
    })
    await sharePdfFile(file, TEXT, 'Share receipt', 'Payment receipt')
    expect(share).toHaveBeenCalledWith({ url: `file://${file}`, message: TEXT }, { subject: 'Payment receipt' })
    expect(presentAtShare).toBe(true)
    expect(isFile(file)).toBe(false)
  })

  test('a refused share reaches the caller', async () => {
    onAndroid()
    const file = await written()
    shareSheet.rejects('E_FAILED')
    await expect(sharePdfFile(file, TEXT, 'title', 'subject')).rejects.toThrow('E_FAILED')
  })
})

test('the native share takes only the kinds of file the app writes', async () => {
  const native = jest.requireMock('../specs/NativeVoltzShare').default as {
    shareFile: (path: string, mime: string, text: string, title: string) => Promise<void>
  }
  await RNFS.mkdir(CARD_DIR)
  await RNFS.writeFile(`${CARD_DIR}/x.html`, '<p>', 'utf8')
  await expect(native.shareFile(`${CARD_DIR}/x.html`, 'text/html', '', 't')).rejects.toThrow('type not shared')
})

test('the text share carries the message alone', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
  await shareAddressText(`Pay me in bitcoin at ${ADDRESS}`)
  expect(share).toHaveBeenCalledWith({ message: `Pay me in bitcoin at ${ADDRESS}` })
})

// react-native-svg on iOS maps the viewBox onto the view's own bounds (RNSVGSvgView drawToContext),
// whatever size toDataURL is asked for, and on Android onto the bitmap it is asked for (SvgView
// drawChildren). So on iOS the Svg exported must be laid out at the export size, or the card lands in
// the top left corner of a larger, partly transparent PNG.
describe('the PNG the share sheet draws', () => {
  type Drawn = { width: unknown; height: unknown; options: unknown }

  async function sendCard(): Promise<{ drawn: Drawn[]; tree: ReactTestRenderer.ReactTestRenderer }> {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <AddressShareSheet
          card={{ address: ADDRESS, lnurl: LNURL }}
          onClose={() => undefined}
          mayShare={async () => true}
        />,
      )
    })
    const drawn: Drawn[] = []
    for (const node of tree.root.findAllByType(Svg)) {
      ;(node.instance as Svg).toDataURL = (done: (png: string) => void, options?: object) => {
        drawn.push({ width: node.props.width, height: node.props.height, options })
        done(PNG)
      }
    }
    const send = tree.root
      .findAllByType(GradientButton)
      .find(found => found.props.label === i18n.t('receive.lnShareCard'))
    await ReactTestRenderer.act(async () => send?.props.onPress())
    await ReactTestRenderer.act(async () => {
      for (let tick = 0; tick < 4; tick += 1) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
      }
    })
    return { drawn, tree }
  }

  test.each([3, 2])(
    'on iOS at %dx comes from an Svg laid out at the export size, so the card fills the PNG',
    async scale => {
      jest.spyOn(PixelRatio, 'get').mockReturnValue(scale)
      const { drawn, tree } = await sendCard()
      const side = CARD_SIZE / scale
      expect(cardExportSize()).toEqual({ width: side, height: side })
      expect(drawn).toEqual([{ width: side, height: side, options: { width: side, height: side } }])
      expect(Share.share).toHaveBeenCalledTimes(1)
      ReactTestRenderer.act(() => tree.unmount())
    },
  )

  test('on Android comes from the preview, drawn onto a bitmap of the export pixels', async () => {
    onAndroid()
    const { drawn, tree } = await sendCard()
    expect(drawn).toHaveLength(1)
    expect(drawn[0].options).toEqual({ width: CARD_SIZE, height: CARD_SIZE })
    expect(drawn[0].width).toBeLessThanOrEqual(280)
    expect(tree.root.findAll(node => node.props.testID === 'address-card-export')).toEqual([])
    ReactTestRenderer.act(() => tree.unmount())
  })

  test('the copy iOS exports carries the code of the preview, in capitals', async () => {
    jest.spyOn(PixelRatio, 'get').mockReturnValue(3)
    const { tree } = await sendCard()
    const codes = tree.root.findAllByType(AddressCard).map(card => card.props.qrValue)
    expect(codes).toEqual([LNURL.toUpperCase(), LNURL.toUpperCase()])
    ReactTestRenderer.act(() => tree.unmount())
  })

  test('the copy iOS exports is out of sight, out of reach and out of the accessibility tree', async () => {
    jest.spyOn(PixelRatio, 'get').mockReturnValue(3)
    const { tree } = await sendCard()
    const [copy] = tree.root.findAll(
      node => node.props.testID === 'address-card-export' && typeof node.type === 'string',
    )
    expect(copy.props.pointerEvents).toBe('none')
    expect(copy.props.accessibilityElementsHidden).toBe(true)
    expect(copy.props.importantForAccessibility).toBe('no-hide-descendants')
    expect(copy.props.style).toMatchObject({ position: 'absolute', opacity: 0 })
    ReactTestRenderer.act(() => tree.unmount())
  })
})

// The iOS share sheet offers Save Image for a PNG, and iOS ends an app that adds to the photo library
// without saying why in Info.plist. The app itself never writes there.
test('Info.plist says why the app may add to the photo library, for the Save Image the share sheet offers', () => {
  const plist = fs.readFileSync(path.join(__dirname, '..', 'ios', 'VoltzWallet', 'Info.plist'), 'utf8')
  expect(plist).toMatch(/<key>NSPhotoLibraryAddUsageDescription<\/key>\s*<string>[^<]+<\/string>/)
  const src = path.join(__dirname, '..', 'src')
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    )
  const writers = files(src).filter(file =>
    /CameraRoll|PHPhotoLibrary|saveToCameraRoll|photo-library|cameraroll/i.test(fs.readFileSync(file, 'utf8')),
  )
  expect(writers).toEqual([])
})
