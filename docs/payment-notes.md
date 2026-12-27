# Payment notes

A person can write a note on any payment, in the payment's detail. The note is kept on this device
only, per wallet, and nothing in the app sends it anywhere. `src/wallet/paymentNotes.ts` is its only
writer.

## What the person sees

- The detail has a "Your note" row before the technical details. It shows Add, the note, a skeleton
  while the note is read, or a line saying it could not be read. Tapping Add or the note swaps the
  sheet's body for the editor, as the receipt preview does: iOS refuses to present a Modal over
  another one, so the editor is never a Modal of its own. Where the detail stands beside the list
  (see [design-system](design-system.md)), the sheet opens on the editor, over both, and closing it goes
  back to the detail.
- A save under way when the editor is closed beside the list still lands. Until it does the row reads as
  loading, so no editor opens on the text being replaced; one that fails puts the note back as it was.
- Three things under the open editor leave the typed text alone: the skeleton of a new connection's first
  sync, a list read again and a row that leaves the list. A lock, a wallet switch or leaving the screen ends it.
- Touching the chosen payment's row again reads a note that could not be read, since there is no sheet to
  close and open.
- Save trims the text and keeps it. An empty text removes the note. A note holds at most 280
  characters, counted in code points (`Array.from`), so an emoji counts once; the editor cuts what is
  typed past the limit, never inside a joined emoji, a base with its marks or a flag (`capNote`).
- A note takes the title of its payment's row in History and on the asset screen, in up to two lines.
  The direction stays in the badge and the amount's sign, and the row's title carries an
  accessibility label with the direction and the note together.
- The invoice's own description stays in the detail, under "Description"
  (`history.detail.description`).

## Storage

- One file per wallet, `Documents/payment-notes/<encodeURIComponent(walletId)>.json`, holding
  `{ version: 1, walletId, notes: { [paymentId]: { text, updatedAt } } }`. A file that names another
  wallet is not read as this one.
- Every read and write goes through `durableFile` in the module's own queue, so a process killed mid
  write leaves the previous file whole.
- The text exists nowhere else, so unlike `conversion-notes.json` a torn file is never written over
  nor read as empty for the next write: the read that finds it sets it aside (`setAside`, bytes kept
  as `<file>.unreadable`) and the wallet starts again with no notes. A read the platform refuses
  rejects; the detail then says the note could not be read and offers no Add, and a save writes
  nothing.
- The folder is created with `NSURLIsExcludedFromBackupKey` before every write, so the notes stay out
  of iCloud and computer backups, as the SDK's folder does. Android backs up nothing
  (`allowBackup="false"`). A restore on another device starts with no notes.

## Which wallet

`sparkListHistory` and `sparkGetPayment` add the notes of the connected wallet, and only while it is
the session's active wallet (`getActiveWalletId`). The detail reads and writes through
`sparkNotesWalletId`, which answers the same wallet or null. In the decoy session, with the SDK still
on the wallet before it, nothing of that wallet's notes is read or written. A note read that fails
leaves the rows without notes and never fails the list. The history export reads them through
`exportNotesFor` instead, which rejects on a read the platform refuses, so the export fails rather than
make a file without its notes.

## What never happens

- A note is never sent to the gateway or any server. `paymentNotes.ts` imports only the file system,
  `durableFile` and a type, which `__tests__/paymentNotes.test.ts` holds.
- A note never reaches a receipt: `receipt.ts` and `ReceiptShare.tsx` never read it, held by the same
  test file. The receipt goes to another person; the note is private.
- Removing a wallet (`removeWallet`, and so `eraseEverything`) deletes its note file, its temporary
  copy and every copy set aside for it, and nothing of another wallet. A save begun before the removal
  carries the wallet's era and writes nothing after it, so a wallet that comes back on the same id
  starts with no notes. A forget that fails never stops the removal, and every removal then takes
  each note file no listed wallet owns, so a file an earlier removal left goes with the next one. A
  list that cannot be read takes nothing.
