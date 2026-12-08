# Decoy PIN

A second PIN that opens the app showing one wallet. The real PIN opens every wallet, as before. The
decoy PIN is set on the PIN settings screen, needs two or more wallets, and names the wallet it opens.
The sentences that name it add the wallet's id as the drawer shows it, since two wallets may share a
name.

## The session

`src/wallet/session.ts` holds which session the last unlock opened: `full`, or `decoy` with the decoy
wallet's id. It lives in memory only, so nothing on disk tells the two apart, and a new process starts
in the full session behind the lock until a PIN chooses. Modules that carry state across screens clear
it on `onSessionChanged`. `App.tsx` switches in `passLock`: it waits for the navigator to unmount,
waits until no send is in flight and disconnects the SDK, sets the session, reloads the dollar mode and
mounts the navigator again under a new key, so no screen of one session renders data of the other.

## What the decoy session sees and refuses

- **The wallet list.** `loadRegistry()` is the session's view: in the decoy session it lists the decoy
  wallet alone, and `getActiveWalletId` answers that wallet. `loadAllWallets()` reads every wallet and
  has a closed list of importers, held by `__tests__/decoyRegistrySource.test.ts`; screens, components
  and navigation never import it. The decoy session never writes the active wallet pointer on disk.
- **Refusals.** Adding, removing and reordering wallets, switching to another wallet, turning biometric
  unlock on or off, saving or moving the decoy PIN, and every decoy setting refuse in the decoy session
  (`refuseInDecoy`, `DecoySessionRefuses`). The routes of the decoy settings and of Add wallet render nothing and go back.
- **Screens.** PIN settings show Change PIN and Street protection only. Wallets show the one wallet with
  no Edit and no Add wallet. Support and street protection read only the decoy wallet's own records.
- **Words.** `readWordsFor` shows the words of the session's wallet only.

## The PIN check

`enterPin(pin, accept)` reads the real entry (`com.voltz.wallet.pin`) and the decoy entry
(`com.voltz.wallet.pin.decoy`, the wallet id as its username) on every attempt. `accept: 'either'` is
passed by the boot lock and the relock only, and opens the session the PIN names. Every other keypad
passes `'session'`, where only the PIN of the open session is accepted.

The failure count (`com.voltz.wallet.pin.failures`) is shared by both PINs:

- An attempt adds one before comparing. Only the real PIN, or a biometric unlock in the full session,
  clears the count. A decoy PIN match puts back the count from before the attempt and starts no wait.
- In the decoy session, Change PIN counts its new PIN as an attempt under the same wait, and refuses
  while a wait runs (`PinWaitRunning`). A new PIN equal to the real one answers done and writes nothing.
- Any function reachable in the decoy session that compares a given PIN with the real one refuses
  first or goes through the count. `__tests__/decoyPin.test.ts` holds the callers of `verifyPin`.

A decoy PIN equal to the real PIN is refused (`PinsMustDiffer`), and so is a real PIN changed to equal
the decoy PIN. The first PIN of an install deletes any decoy entry an earlier install left in the
Keychain (`persistPin` in `App.tsx`), since iOS can keep Keychain items after an app is deleted.

## Biometrics

While a decoy PIN exists, the lock offers no biometric (`lockBiometricsAllowed`), since a biometric
opens the full session. The biometric entry stays: the words guard and street protection still confirm
with it inside an open session.

## Notifications

While a decoy PIN exists, or when that cannot be read, payment notices carry no amount for every wallet
(`pushToken.ts`, the `push.*Plain` keys). The gateway keeps the wording until the device registers
again, so a decoy that comes, moves or goes owes a registration, which `App.tsx` retries on each return
to the foreground and on each `Synced` until one succeeds.

## Removing wallets

Removing the decoy wallet, or a removal in the full session that leaves fewer than two wallets, turns
the decoy PIN off in the same step, and the confirm says so (`decoyRemoval.ts`). Forgot PIN erases every
wallet in both sessions, as before.

## Release checks that need a device

- The decoy Keychain entry on a real iPhone and a real Android phone, including after delete and
  reinstall on iOS.
- No biometric offered at the lock on a device with Face ID or a fingerprint enrolled.
- A notice from the gateway with no amount, on a device, after the decoy is turned on.
