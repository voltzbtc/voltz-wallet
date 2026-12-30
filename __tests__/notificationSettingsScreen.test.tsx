import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Linking } from 'react-native'
import i18n from '../src/i18n'
import { NotificationSettingsScreen } from '../src/screens/NotificationSettingsScreen'
import { MenuRow } from '../src/components/MenuRow'
import { hasDecoyPin } from '../src/wallet/pin'
import { walletsStillToOpen } from '../src/wallet/pushPending'
import { setSession } from '../src/wallet/session'

// A build without the Spark reader, whatever the local .env says; the row it adds is sparkNoticeRow.test.tsx's.
jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getSparkReaderPubkey: () => null,
}))
jest.mock('../src/wallet/pin', () => ({
  ...jest.requireActual('../src/wallet/pin'),
  hasDecoyPin: jest.fn(async () => false),
}))
jest.mock('../src/wallet/pushPending', () => ({ walletsStillToOpen: jest.fn(async () => []) }))

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<NotificationSettingsScreen />)
  })
  return tree
}

function row(tree: ReactTestRenderer.ReactTestRenderer) {
  return tree.root.findAllByType(MenuRow).find(node => node.props.label === i18n.t('notifications.openSystem'))!
}

afterEach(() => {
  jest.restoreAllMocks()
})

test('the row opens the system settings', async () => {
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined)
  const tree = await render()
  await ReactTestRenderer.act(async () => row(tree).props.onPress())
  expect(settings).toHaveBeenCalledTimes(1)
})

test('settings that refuse to open leave no rejection behind, and the row stays', async () => {
  jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('no settings activity'))
  const tree = await render()
  await ReactTestRenderer.act(async () => {
    await expect(row(tree).props.onPress()).resolves.toBeUndefined()
  })
  expect(row(tree)).toBeDefined()
})

// The line under the intro (Figma, 1.0.14 · Avisos de todas as carteiras): in the full session, the
// wallets the phone does not notify yet, or beside a decoy PIN that only the open wallet notifies. The
// decoy session shows neither, since it has to look like a phone with one wallet and no decoy.
describe('the line under the intro', () => {
  const decoy = jest.mocked(hasDecoyPin)
  const toOpen = jest.mocked(walletsStillToOpen)
  const texts = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(node => typeof node.props.children === 'string').map(node => node.props.children as string)
  // What sits between the intro and the system settings row.
  const between = (tree: ReactTestRenderer.ReactTestRenderer): string[] => {
    const all = [...new Set(texts(tree))]
    expect(all).toContain(i18n.t('notifications.settingsIntro'))
    expect(all).toContain(i18n.t('notifications.openSystem'))
    return all.slice(all.indexOf(i18n.t('notifications.settingsIntro')) + 1, all.indexOf(i18n.t('notifications.openSystem')))
  }
  const language = (code: string) => ReactTestRenderer.act(async () => {
    await i18n.changeLanguage(code)
  })

  beforeEach(() => {
    decoy.mockReset().mockResolvedValue(false)
    toOpen.mockReset().mockResolvedValue([])
  })

  afterEach(async () => {
    setSession({ kind: 'full' })
    await language('en-US')
  })

  test('names nothing when every wallet notifies', async () => {
    expect(between(await render())).toEqual([])
    expect(toOpen).toHaveBeenCalledTimes(1)
  })

  // An unnamed wallet comes back as its fingerprint, and the line shows it as given.
  test('names unnamed wallets by the fingerprints it is given', async () => {
    toOpen.mockResolvedValue(['b1bd9e68', 'Savings', '367b18a8'])
    expect(between(await render())).toEqual(['Open b1bd9e68, Savings and 367b18a8 once so they notify too.'])
  })

  test.each([
    [['Savings'], 'Open Savings once so it notifies too.'],
    [['Savings', 'Travel'], 'Open Savings and Travel once so they notify too.'],
    [['Savings', 'Travel', 'Rent'], 'Open Savings, Travel and Rent once so they notify too.'],
  ])('names %j between the intro and the system settings row', async (names, line) => {
    toOpen.mockResolvedValue(names)
    expect(between(await render())).toEqual([line])
  })

  test('says the Figma words in pt-BR, for one wallet, two and the decoy PIN', async () => {
    await language('pt-BR')
    toOpen.mockResolvedValue(['Poupança'])
    expect(between(await render())).toEqual(['Abra Poupança uma vez para ela também avisar.'])
    toOpen.mockResolvedValue(['Poupança', 'Viagem'])
    expect(between(await render())).toEqual(['Abra Poupança e Viagem uma vez para elas também avisarem.'])
    decoy.mockResolvedValue(true)
    expect(between(await render())).toEqual(['Com o PIN de fachada ligado, só a carteira aberta avisa.'])
  })

  // A locale that sets each name in corner brackets joins the list with them.
  test('joins a list in the locale\'s own way', async () => {
    toOpen.mockResolvedValue(['Savings', 'Travel', 'Rent'])
    await language('zh')
    expect(between(await render())).toEqual(['请分别打开一次钱包「Savings」、「Travel」和「Rent」，让它们也能收到通知。'])
    await language('ja')
    expect(between(await render())).toEqual(['ウォレット「Savings」「Travel」と「Rent」も通知を受け取れるよう、それぞれ一度開いてください。'])
  })

  test.each(['ar', 'he', 'ur'])('keeps each name of a list in one piece in %s', async code => {
    toOpen.mockResolvedValue(['21 Club', 'Ana!', '(loja)'])
    await language(code)
    const direction = jest.replaceProperty(I18nManager, 'isRTL', true)
    const [line] = between(await render())
    direction.restore()
    for (const name of ['21 Club', 'Ana!', '(loja)']) {
      expect(line).toContain(`\u2068${name}\u2069`)
    }
  })

  test('beside a decoy PIN says only the open wallet notifies, and reads no list', async () => {
    decoy.mockResolvedValue(true)
    toOpen.mockResolvedValue(['Savings'])
    expect(between(await render())).toEqual(['With the decoy PIN on, only the open wallet notifies.'])
    expect(toOpen).not.toHaveBeenCalled()
  })

  // The screen reads both again when the language changes, and a decoy PIN found then outranks the list
  // read before it.
  test('the decoy line takes the place of a list read before the decoy PIN was found', async () => {
    toOpen.mockResolvedValue(['Savings'])
    const tree = await render()
    expect(between(tree)).toEqual(['Open Savings once so it notifies too.'])
    decoy.mockResolvedValue(true)
    await language('en-GB')
    expect(between(tree)).toEqual(['With the decoy PIN on, only the open wallet notifies.'])
  })

  // Every registration then counts a decoy, so a list of wallets to open would be false, and the decoy
  // line would name a decoy PIN that may not exist.
  test('says nothing about the decoy PIN, and names no wallet, when whether one exists cannot be read', async () => {
    decoy.mockRejectedValue(new Error('keychain'))
    toOpen.mockResolvedValue(['Savings'])
    const tree = await render()
    expect(between(tree)).toEqual([])
    expect(texts(tree)).not.toContain(i18n.t('notifications.decoyOpenWallet'))
    expect(toOpen).not.toHaveBeenCalled()
  })

  test('a list read that fails names nothing', async () => {
    toOpen.mockRejectedValue(new Error('keychain'))
    expect(between(await render())).toEqual([])
  })

  test('the decoy session shows neither line, and reads neither the decoy PIN nor the list', async () => {
    decoy.mockResolvedValue(true)
    toOpen.mockResolvedValue(['Savings'])
    setSession({ kind: 'decoy', wallet: 'primary' })
    const tree = await render()
    expect(between(tree)).toEqual([])
    expect(texts(tree)).not.toContain(i18n.t('notifications.decoyOpenWallet'))
    expect(decoy).not.toHaveBeenCalled()
    expect(toOpen).not.toHaveBeenCalled()
  })
})
