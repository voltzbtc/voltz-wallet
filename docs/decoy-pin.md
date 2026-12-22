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

While a decoy PIN exists, or when that cannot be read, every registration of either session is a v5,
so the phone notifies only the wallet that registered last, its open one, and payment notices carry no
amount (`pushToken.ts`, the `push.*Plain` keys). Without one the phone notifies every wallet that opened
on it (`docs/push-notifications.md`, Every wallet). The decoy session never shows a notice about a
wallet outside it: a message whose reference it does not know is dropped in front and a tap on one opens
the decoy wallet with no switch. The full session says that only the open wallet is notified, under
the intro of the Notifications settings and in the Spark notice sheet, and the decoy session never
does; it shows no line naming wallets still to open either. The gateway keeps the wording until the device
registers again, so a decoy that comes, moves or goes owes a registration, which `App.tsx` retries on each return
to the foreground and on each `Synced` until one succeeds.

Turning the decoy PIN on, or moving it to another wallet, writes the PIN only once this phone's
registration is proven to notify no hidden wallet (`saveDecoyAfterRegistering` in `pushToken.ts`), so a
hidden wallet's payment never reaches the lock screen of a phone opened with the decoy PIN.

- With notifications allowed and a push token, the open wallet registers a v5 with plain wording inside
  the registration turn, and the PIN is written in that same turn only after the gateway answered 200
  with `applied: true`. The v5 is device only, and a phone that notifies one wallet words its Spark
  notices from that wallet's watch row, so when the wallet's Spark notice is on the save also registers
  its watch with plain wording after the v5, and a watch the gateway did not take writes nothing. No
  registration of this install runs between the answers and the write.
- With notifications off, the save retires every listed wallet, sends the forgets the app owes and
  writes once none is left, with no registration. A wallet list that cannot be read, or any wallet's
  retire that fails (`PushResetFailed` included), writes nothing, since such a wallet may still count at
  the gateway with no forget queued.
- With no push token, the save writes as before only while the install's v6 mark is absent
  (`pushEpoch.ts`), which proves no registration of this phone was ever a v6. With the mark, or a mark
  read the Keychain refuses, it writes nothing and throws `DecoyNeedsNotificationService`. Its message
  names turning notifications off as the way through, since a phone that never gets a token would
  otherwise never pass.
- With no push platform, no gateway domain or an iOS build without the notification bridge, nothing is
  registered and the save writes as before.
- Anything else writes nothing and throws `DecoyNeedsConnection`. The keypad says either refusal when
  turning the decoy on, and the settings say it under the caption when moving it.

The save waits at most 30 s for the turn and 30 s for each of its own steps. Changing the decoy PIN on
the same wallet, and turning it off, change no wallet the decoy opens and keep the registration owed
above. `__tests__/decoyPush.test.ts` holds the save.

## Removing wallets

Removing the decoy wallet, or a removal in the full session that leaves fewer than two wallets, turns
the decoy PIN off in the same step, and the confirm says so (`decoyRemoval.ts`). Forgot PIN erases every
wallet in both sessions, as before.

## Release checks that need a device

- The decoy Keychain entry on a real iPhone and a real Android phone, including after delete and
  reinstall on iOS.
- No biometric offered at the lock on a device with Face ID or a fingerprint enrolled.
- A notice from the gateway with no amount, on a device, after the decoy is turned on.
- Turning the decoy on in airplane mode refuses with one of the two messages and writes no PIN; an
  Android build without Google Play, never registered as a v6, saves it.
