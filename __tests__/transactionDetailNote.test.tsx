import React, { useLayoutEffect } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Modal, ScrollView, Text } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import RNFS from 'react-native-fs'
import '../src/i18n'
import { TransactionDetailSheet } from '../src/components/TransactionDetailSheet'
import { ErrorBox } from '../src/components/ErrorBox'
import { Field } from '../src/components/Field'
import { GradientButton } from '../src/components/GradientButton'
import { Sheet } from '../src/components/Sheet'
import { Skeleton } from '../src/components/Skeleton'
import { Touch } from '../src/components/Touch'
import { formatSats } from '../src/wallet/amount'
import type { HistoryItem } from '../src/wallet/payment'
import { readNote, setNote } from '../src/wallet/paymentNotes'
import { sparkConnectedWalletId, sparkNotesWalletId } from '../src/wallet/spark'

// The wallet whose notes the sheet may reach. Null is no such wallet, as in the decoy session with the
// SDK still on the wallet before it.
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkConnectedWalletId: jest.fn(),
  sparkNotesWalletId: jest.fn(),
}))

type Tree = ReactTestRenderer.ReactTestRenderer

const fs = RNFS as unknown as { __reset: () => void }

const PAY: HistoryItem = {
  id: 'pay-1',
  direction: 'sent',
  status: 'complete',
  amountSat: 21_000,
  feesSat: 21,
  timestamp: 1_700_000_300,
  method: 'spark',
  asset: null,
}
const OTHER: HistoryItem = { ...PAY, id: 'pay-2' }

beforeEach(() => {
  fs.__reset()
  jest.restoreAllMocks()
  jest.mocked(sparkNotesWalletId).mockReset()
  jest.mocked(sparkNotesWalletId).mockResolvedValue('w_a')
  jest.mocked(sparkConnectedWalletId).mockReset()
})

async function render(
  item: HistoryItem,
  onNoteSaved: (id: string, note: string | null) => void = () => undefined,
): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <TransactionDetailSheet item={item} onClose={() => undefined} onNoteSaved={onNoteSaved} />,
    )
  })
  return tree
}

function shown(tree: Tree): string {
  return tree.root
    .findAllByType(Text)
    .map(node => (typeof node.props.children === 'string' ? node.props.children : ''))
    .join(' ')
}

const noteRow = (tree: Tree) => tree.root.findAllByType(Touch).find(n => String(n.props.label).startsWith('Your note'))

async function press(onPress: () => unknown): Promise<void> {
  await ReactTestRenderer.act(async () => {
    onPress()
  })
}

async function type(tree: Tree, text: string): Promise<void> {
  await ReactTestRenderer.act(async () => tree.root.findByType(Field).props.onChangeText(text))
}

const button = (tree: Tree, label: string) =>
  tree.root.findAllByType(GradientButton).find(n => n.props.label === label)!

describe('the note row', () => {
  test('offers Add on a payment with no note, and the editor takes the sheet body', async () => {
    const tree = await render(PAY)

    expect(noteRow(tree)?.props.label).toBe('Your note, Add')
    await press(noteRow(tree)!.props.onPress)

    expect(tree.root.findAllByType(Field)).toHaveLength(1)
    expect(shown(tree)).not.toContain('Date')
    // One sheet, never a second Modal over it, and it rises with the keyboard.
    expect(tree.root.findAllByType(Modal)).toHaveLength(1)
    expect(tree.root.findByType(Sheet).props.keyboard).toBe(true)
  })

  test('shows the note written on the payment', async () => {
    await setNote('w_a', PAY.id, 'Pizza with Alice')

    const tree = await render(PAY)

    expect(shown(tree)).toContain('Pizza with Alice')
    expect(noteRow(tree)?.props.label).toBe('Your note, Pizza with Alice')
  })

  // A note is the person's own text, so beside its label it wraps in full, as it does stacked.
  test('wraps a long note in full beside its label, never cut to a line count', async () => {
    const sideBySide = jest.spyOn(require('../src/hooks/useSideBySide'), 'useSideBySide').mockReturnValue(true)
    const long = 'Dinner with Alice and Bob at the corner place, split three ways, and the tip on top of it all'
    await setNote('w_a', PAY.id, long)

    const tree = await render(PAY)

    const text = tree.root.findAllByType(Text).find(node => node.props.children === long)!
    expect(sideBySide).toHaveBeenCalled()
    expect(text.props.numberOfLines).toBeUndefined()
    sideBySide.mockRestore()
  })

  // The same payment id in two wallets reads only the session wallet's note (I1).
  test('reads the note of the wallet the session is on, never another wallet with the same id', async () => {
    await setNote('w_a', PAY.id, 'From wallet A')
    await setNote('w_b', PAY.id, 'From wallet B')
    jest.mocked(sparkNotesWalletId).mockResolvedValue('w_b')

    const tree = await render(PAY)

    expect(shown(tree)).toContain('From wallet B')
    expect(shown(tree)).not.toContain('From wallet A')
  })

  test('draws a skeleton while the note is read, with nothing to tap', async () => {
    jest.mocked(sparkNotesWalletId).mockReturnValue(new Promise(() => undefined))

    const tree = await render(PAY)

    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(noteRow(tree)).toBeUndefined()
    expect(shown(tree)).not.toContain('Add')
  })

  // A refused read offers no Add, since a save could then only write over unread notes (I2).
  test('says the note could not be read, and offers no Add, when the platform refuses the read', async () => {
    await setNote('w_a', PAY.id, 'Kept')
    const real = RNFS.readFile.bind(RNFS)
    jest.spyOn(RNFS, 'readFile').mockImplementation((async (at: string, encoding?: string) => {
      if (at.includes('payment-notes')) {
        throw new Error('EACCES')
      }
      return real(at, encoding)
    }) as never)

    const tree = await render(PAY)

    expect(shown(tree)).toContain('Could not be read')
    expect(noteRow(tree)).toBeUndefined()
    expect(shown(tree)).not.toContain('Add')
  })

  // With no wallet whose notes the session may read, nothing is read or written (I11).
  test('reads nothing when no wallet may be read, as in the decoy session on another connection', async () => {
    await setNote('w_a', PAY.id, 'Not for the decoy')
    jest.mocked(sparkNotesWalletId).mockResolvedValue(null)

    const tree = await render(PAY)

    expect(shown(tree)).toContain('Could not be read')
    expect(shown(tree)).not.toContain('Not for the decoy')
    expect(noteRow(tree)).toBeUndefined()
  })

  test('a read that answers after the sheet moved to another payment is dropped', async () => {
    await setNote('w_a', PAY.id, 'Note of the first payment')
    let answerFirst!: (id: string) => void
    jest
      .mocked(sparkNotesWalletId)
      .mockReturnValueOnce(new Promise(resolve => (answerFirst = resolve)))
      .mockResolvedValue('w_a')
    const tree = await render(PAY)

    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={OTHER} onClose={() => undefined} />)
    })
    await ReactTestRenderer.act(async () => answerFirst('w_a'))

    expect(shown(tree)).not.toContain('Note of the first payment')
    expect(noteRow(tree)?.props.label).toBe('Your note, Add')
  })
})

// The detail of one payment gives its place to another's with no close between them, by a link and beside
// the list, and a payment can be closed and opened again while a read of it is still out.
describe('what belongs to one payment', () => {
  const A: HistoryItem = { ...PAY, destination: 'spark1destinationofthefirstpayment' }
  const B: HistoryItem = { ...OTHER, amountSat: 42_000, destination: 'spark1destinationofthesecondpayment' }
  const copyRow = (tree: Tree) =>
    tree.root.findAllByType(Touch).find(n => String(n.props.label).startsWith('Destination'))!

  test('Copied stays with the payment it was copied from', async () => {
    const tree = await render(A)
    await press(copyRow(tree).props.onPress)
    expect(Clipboard.setString).toHaveBeenLastCalledWith(A.destination)
    expect(copyRow(tree).findAllByType(Text).map(n => n.props.children)).toContain('Copied')

    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={B} onClose={() => undefined} />)
    })

    const row = copyRow(tree).findAllByType(Text).map(n => n.props.children)
    expect(row).not.toContain('Copied')
    expect(row).toContain('spark1destin…dpayment')
  })

  test('a payment opened again reads its address, not the Copied line it closed on', async () => {
    const tree = await render(A)
    await press(copyRow(tree).props.onPress)
    await ReactTestRenderer.act(async () => tree.update(<TransactionDetailSheet item={null} onClose={() => undefined} />))
    await ReactTestRenderer.act(async () => tree.update(<TransactionDetailSheet item={A} onClose={() => undefined} />))

    expect(copyRow(tree).findAllByType(Text).map(n => n.props.children)).toContain('spark1destin…tpayment')
  })

  // Read at each commit, since a reset made by an effect comes one commit after the other payment is drawn.
  test('no commit draws the note, the Copied line or the failed receipt of one payment under another', async () => {
    await setNote('w_a', A.id, 'Note of the first payment')
    let tree!: Tree
    const commits: string[] = []
    function Watch({ item }: { item: HistoryItem }): React.JSX.Element {
      useLayoutEffect(() => {
        if (tree) {
          commits.push(shown(tree))
        }
      })
      return (
        <TransactionDetailSheet
          item={item}
          onClose={() => undefined}
          readPayment={async () => {
            throw new Error('offline')
          }}
        />
      )
    }
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Watch item={A} />)
    })
    await press(button(tree, 'Share receipt').props.onPress)
    await press(copyRow(tree).props.onPress)
    const failed = tree.root.findByType(ErrorBox).props.message as string
    expect(shown(tree)).toContain('Note of the first payment')
    expect(shown(tree)).toContain('Copied')
    expect(shown(tree)).toContain(failed)

    commits.length = 0
    await ReactTestRenderer.act(async () => {
      tree.update(<Watch item={B} />)
    })

    expect(commits.length).toBeGreaterThan(0)
    for (const drawn of commits) {
      expect(drawn).toContain(formatSats(B.amountSat))
      expect(drawn).not.toContain('Note of the first payment')
      expect(drawn).not.toContain('Copied')
      expect(drawn).not.toContain(failed)
    }
  })

  test('a note being written never moves to another payment', async () => {
    const tree = await render(A)
    await press(noteRow(tree)!.props.onPress)
    await type(tree, 'Rent')

    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={B} onClose={() => undefined} />)
    })

    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    await press(noteRow(tree)!.props.onPress)
    expect(tree.root.findByType(Field).props.value).toBe('')
  })

  test('a note read still out when the payment is opened again gives way to the newer one', async () => {
    let answerFirst!: (id: string | null) => void
    jest
      .mocked(sparkNotesWalletId)
      .mockReturnValueOnce(new Promise(resolve => (answerFirst = resolve)))
      .mockResolvedValue('w_a')
    const tree = await render(A)
    await ReactTestRenderer.act(async () => tree.update(<TransactionDetailSheet item={null} onClose={() => undefined} />))
    await ReactTestRenderer.act(async () => tree.update(<TransactionDetailSheet item={A} onClose={() => undefined} />))
    expect(noteRow(tree)?.props.label).toBe('Your note, Add')

    await ReactTestRenderer.act(async () => answerFirst(null))

    expect(shown(tree)).not.toContain('Could not be read')
    expect(noteRow(tree)?.props.label).toBe('Your note, Add')
  })

  describe('a save still under way when the payment closes', () => {
    async function closeWhileSaving(saved: jest.Mock) {
      let settle!: { kept: () => void; refused: (cause: Error) => void }
      const disk = new Promise<void>((resolve, reject) => (settle = { kept: resolve, refused: reject }))
      const write = RNFS.writeFile
      jest.spyOn(RNFS, 'writeFile').mockImplementationOnce((...file) => disk.then(() => write(...file)))
      const sheet = (item: HistoryItem | null) => (
        <TransactionDetailSheet item={item} onClose={() => undefined} onNoteSaved={saved} />
      )
      const tree = await render(A, saved)
      await press(noteRow(tree)!.props.onPress)
      await type(tree, 'Rent')
      await press(button(tree, 'Save').props.onPress)
      await ReactTestRenderer.act(async () => tree.update(sheet(null)))
      return { tree, settle, open: () => ReactTestRenderer.act(async () => tree.update(sheet(A))) }
    }

    // The list can be another wallet's by then, and two wallets can hold one id.
    test.each([
      ['tells the list', 'w_a', [[A.id, 'Rent']]],
      ['tells the list of another wallet nothing', 'w_b', []],
      ['tells it nothing with no connection to say whose it is', null, []],
    ])('%s', async (_name, connected, told) => {
      const saved = jest.fn()
      const { settle } = await closeWhileSaving(saved)
      jest.mocked(sparkConnectedWalletId).mockReturnValue(connected)
      await ReactTestRenderer.act(async () => settle.kept())
      expect(await readNote('w_a', A.id)).toBe('Rent')
      expect(saved.mock.calls).toEqual(told)
    })

    // The payment can be another wallet's of the same id, whose note only its own read can say.
    test.each([['lands', 'kept'], ['fails', 'refused']] as const)('and %s with it open again, says nothing of a note still being read', async (_name, end) => {
      const { tree, settle, open } = await closeWhileSaving(jest.fn())
      jest.mocked(sparkNotesWalletId).mockReturnValue(new Promise(() => undefined))
      await open()
      expect(noteRow(tree)).toBeUndefined()
      await ReactTestRenderer.act(async () => settle[end](new Error('ENOSPC')))
      expect(noteRow(tree)).toBeUndefined()
      expect(tree.root.findAllByType(Field)).toHaveLength(0)
    })

    test('and fails with it open again, opens no editor by itself', async () => {
      const { tree, settle, open } = await closeWhileSaving(jest.fn())
      await open()
      await ReactTestRenderer.act(async () => settle.refused(new Error('ENOSPC')))
      expect(tree.root.findAllByType(Field)).toHaveLength(0)
      expect(noteRow(tree)?.props.label).toBe('Your note, Add')
    })
  })

  // What the field of a payment that left still sends, as a keyboard's last change can.
  test('a change typed in the note of a payment no longer shown reaches no other', async () => {
    const tree = await render(A)
    await press(noteRow(tree)!.props.onPress)
    const late = tree.root.findByType(Field).props.onChangeText
    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={B} onClose={() => undefined} />)
    })
    await ReactTestRenderer.act(async () => late('Rent'))
    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    expect(noteRow(tree)?.props.label).toBe('Your note, Add')
  })

  test('a receipt still being checked when the payment is closed never opens on it again', async () => {
    let answer!: (item: HistoryItem) => void
    const sheet = (item: HistoryItem | null) => (
      <TransactionDetailSheet
        item={item}
        onClose={() => undefined}
        readPayment={() => new Promise(resolve => (answer = resolve))}
      />
    )
    let tree!: Tree
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(sheet(A))
    })
    await press(button(tree, 'Share receipt').props.onPress)
    await ReactTestRenderer.act(async () => tree.update(sheet(null)))
    await ReactTestRenderer.act(async () => tree.update(sheet(A)))
    await ReactTestRenderer.act(async () => answer(A))

    expect(button(tree, 'Share receipt').props.loading).toBe(false)
    expect(noteRow(tree)).toBeDefined()
  })
})

describe('the editor', () => {
  test('saves the note, returns to the detail and tells the list', async () => {
    const saved = jest.fn()
    const tree = await render(PAY, saved)
    await press(noteRow(tree)!.props.onPress)

    await type(tree, '  Pizza with Alice ')
    await press(button(tree, 'Save').props.onPress)

    expect(await readNote('w_a', PAY.id)).toBe('Pizza with Alice')
    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    expect(shown(tree)).toContain('Pizza with Alice')
    expect(saved).toHaveBeenCalledWith(PAY.id, 'Pizza with Alice')
  })

  test('an emptied note is removed and the row offers Add again', async () => {
    await setNote('w_a', PAY.id, 'Old')
    const saved = jest.fn()
    const tree = await render(PAY, saved)
    await press(noteRow(tree)!.props.onPress)
    expect(tree.root.findByType(Field).props.value).toBe('Old')

    await type(tree, '')
    await press(button(tree, 'Save').props.onPress)

    expect(await readNote('w_a', PAY.id)).toBeNull()
    expect(noteRow(tree)?.props.label).toBe('Your note, Add')
    expect(saved).toHaveBeenCalledWith(PAY.id, null)
  })

  test('a save that fails keeps the editor and its text, and says so', async () => {
    const saved = jest.fn()
    const tree = await render(PAY, saved)
    await press(noteRow(tree)!.props.onPress)
    await type(tree, 'Rent')
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))

    await press(button(tree, 'Save').props.onPress)

    expect(tree.root.findByType(Field).props.value).toBe('Rent')
    expect(tree.root.findByType(ErrorBox).props.message).toBe('The note was not saved. Try again.')
    expect(saved).not.toHaveBeenCalled()
    expect(await readNote('w_a', PAY.id)).toBeNull()
  })

  // Save is there only while the note differs from the one kept, compared as it would be kept (I6).
  test('offers Save only for a note other than the one kept, and hides it when put back', async () => {
    await setNote('w_a', PAY.id, 'Old')
    const tree = await render(PAY)
    await press(noteRow(tree)!.props.onPress)
    const saveOffered = () => !button(tree, 'Save').props.disabled
    expect(saveOffered()).toBe(false)
    await type(tree, 'Older')
    expect(saveOffered()).toBe(true)
    await type(tree, ' Old ')
    expect(saveOffered()).toBe(false)
    // A press that reaches it anyway writes nothing.
    jest.spyOn(RNFS, 'writeFile')
    await press(button(tree, 'Save').props.onPress)
    expect(RNFS.writeFile).not.toHaveBeenCalled()
    expect(tree.root.findAllByType(Field)).toHaveLength(1)
  })

  test('a payment with no note offers Save once something is typed, and not for spaces alone', async () => {
    const tree = await render(PAY)
    await press(noteRow(tree)!.props.onPress)
    const saveOffered = () => !button(tree, 'Save').props.disabled
    expect(saveOffered()).toBe(false)
    await type(tree, '   ')
    expect(saveOffered()).toBe(false)
    await type(tree, 'Rent')
    expect(saveOffered()).toBe(true)
  })

  // With the keyboard up and the largest text the field and the two buttons pass the room left.
  test('scrolls whole, with both buttons inside', async () => {
    const tree = await render(PAY)
    await press(noteRow(tree)!.props.onPress)
    const [body, ...others] = tree.root.findAllByType(ScrollView)
    expect(others).toHaveLength(0)
    expect(body!.findAllByType(Field)).toHaveLength(1)
    expect(body!.findAllByType(GradientButton)).toEqual(tree.root.findAllByType(GradientButton))
    expect(body!.findAllByType(GradientButton).map(node => node.props.label)).toEqual(['Save', 'Cancel'])
  })

  test('Cancel returns to the detail and keeps the note as it was', async () => {
    await setNote('w_a', PAY.id, 'Kept')
    const tree = await render(PAY)
    await press(noteRow(tree)!.props.onPress)
    await type(tree, 'Changed')

    await press(button(tree, 'Cancel').props.onPress)

    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    expect(shown(tree)).toContain('Kept')
    expect(await readNote('w_a', PAY.id)).toBe('Kept')
  })

  test('counts in code points and never holds more than the limit', async () => {
    const tree = await render(PAY)
    await press(noteRow(tree)!.props.onPress)

    await type(tree, '\u{1F355}'.repeat(3))
    expect(tree.root.findByType(Field).props.hint).toBe('3/280 · Only on this device')

    await type(tree, 'a'.repeat(300))
    expect(tree.root.findByType(Field).props.value).toBe('a'.repeat(280))
  })
})
