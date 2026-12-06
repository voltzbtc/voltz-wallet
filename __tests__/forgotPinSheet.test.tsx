import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import '../src/i18n'
import { ForgotPinSheet } from '../src/components/ForgotPinSheet'
import { GradientButton } from '../src/components/GradientButton'
import { Notice } from '../src/components/Notice'
import { TabIcon } from '../src/components/TabIcon'
import { Txt } from '../src/components/Txt'
import { countUnconfirmedWallets, eraseAllWallets } from '../src/wallet/wallet'
import { passesDeviceCheck } from '../src/wallet/biometrics'
import { hasDecoyPin } from '../src/wallet/pin'

jest.mock('../src/wallet/wallet', () => ({
  countUnconfirmedWallets: jest.fn(async () => 0),
  eraseAllWallets: jest.fn(),
}))
jest.mock('../src/wallet/biometrics', () => ({ passesDeviceCheck: jest.fn() }))
jest.mock('../src/wallet/pin', () => ({ hasDecoyPin: jest.fn(async () => false) }))

// The press that can cost a wallet never wears the colour that says go.
test('erasing is drawn as danger, and Cancel is the plain way out', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ForgotPinSheet visible onClose={jest.fn()} onErased={jest.fn()} />)
  })
  expect(tree.root.findAllByType(GradientButton).map(button => button.props.variant)).toEqual(['danger', 'secondary'])
})

// The two stacked with one red read as two warnings, and the button lost its place as the action.
test('the warning above the erase is not drawn in the erase button\'s red', async () => {
  jest.mocked(countUnconfirmedWallets).mockResolvedValueOnce(2)
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ForgotPinSheet visible onClose={jest.fn()} onErased={jest.fn()} />)
  })

  const notice = tree.root.findByType(Notice)
  expect(notice.props.tone).not.toBe('danger')
  expect(notice.findAllByType(TabIcon).map(icon => icon.props.name)).toEqual(['alert'])
  expect(notice.findByType(Txt).props.tone).not.toBe('danger')
  expect(tree.root.findAllByType(GradientButton)[0].props.variant).toBe('danger')
})

// The sheet shows at the lock, before a session is open, so a count there would tell whoever holds the
// decoy PIN how many wallets the phone holds (I7). The erase itself is the same.
describe('while a decoy PIN may exist', () => {
  async function open(): Promise<ReactTestRenderer.ReactTestRenderer> {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ForgotPinSheet visible onClose={jest.fn()} onErased={jest.fn()} />)
    })
    return tree
  }

  beforeEach(() => {
    jest.mocked(countUnconfirmedWallets).mockClear()
    jest.mocked(countUnconfirmedWallets).mockResolvedValue(2)
  })

  afterEach(() => {
    jest.mocked(countUnconfirmedWallets).mockResolvedValue(0)
    jest.mocked(hasDecoyPin).mockResolvedValue(false)
  })

  it('shows the count with no decoy PIN', async () => {
    const tree = await open()
    expect(tree.root.findAllByType(Notice)).toHaveLength(1)
  })

  it('shows no count, and reads none, while a decoy PIN exists', async () => {
    jest.mocked(hasDecoyPin).mockResolvedValue(true)
    const tree = await open()
    expect(tree.root.findAllByType(Notice)).toHaveLength(0)
    expect(countUnconfirmedWallets).not.toHaveBeenCalled()
  })

  it('shows no count when whether a decoy PIN exists cannot be read', async () => {
    jest.mocked(hasDecoyPin).mockRejectedValue(new Error('keychain'))
    const tree = await open()
    expect(tree.root.findAllByType(Notice)).toHaveLength(0)
    expect(countUnconfirmedWallets).not.toHaveBeenCalled()
  })

  it('drops a count an earlier opening showed once a decoy PIN exists', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ForgotPinSheet visible onClose={jest.fn()} onErased={jest.fn()} />)
    })
    expect(tree.root.findAllByType(Notice)).toHaveLength(1)
    await ReactTestRenderer.act(async () => {
      tree.update(<ForgotPinSheet visible={false} onClose={jest.fn()} onErased={jest.fn()} />)
    })
    jest.mocked(hasDecoyPin).mockRejectedValue(new Error('keychain'))
    await ReactTestRenderer.act(async () => {
      tree.update(<ForgotPinSheet visible onClose={jest.fn()} onErased={jest.fn()} />)
    })
    expect(tree.root.findAllByType(Notice)).toHaveLength(0)
  })

  it('erases as before', async () => {
    jest.mocked(hasDecoyPin).mockResolvedValue(true)
    jest.mocked(passesDeviceCheck).mockResolvedValue(true)
    const onErased = jest.fn()
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ForgotPinSheet visible onClose={jest.fn()} onErased={onErased} />)
    })
    await ReactTestRenderer.act(async () => {
      tree.root.findAllByType(GradientButton)[0].props.onPress()
    })
    expect(eraseAllWallets).toHaveBeenCalledTimes(1)
    expect(onErased).toHaveBeenCalledTimes(1)
  })
})
