import React, { useMemo } from 'react'
import {
  DefaultTheme,
  NavigationContainer,
  useNavigationContainerRef,
} from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import type { NavigatorScreenParams } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { AppDrawer } from './AppDrawer'
import { backToHomeTab } from './backToHomeTab'
import type { HomeTabsParamList } from './HomeTabs'
import { releaseDeeplinksAfterUnlock, setDeeplinkHandler } from '../wallet/deeplink'
import { isLnurlAuthText, loginRouteId } from '../wallet/lnurlAuth'
import {
  followNoticeTap,
  followPushTap,
  setForegroundNoticeHandler,
  setPushHandler,
  type ForegroundNotice as ForegroundNoticeData,
  type PushDestination,
  type PushTap,
  type TapSteps,
} from '../wallet/pushRoute'
import { sparkBusy } from '../wallet/spark'
import { switchWalletAndConnect } from '../wallet/wallet'
import { formatFingerprint } from '../wallet/walletIdentity'
import { ForegroundNotice } from '../components/ForegroundNotice'
import { useSettledSendNotice } from '../hooks/useSettledSendNotice'
import { useStoreReview } from '../hooks/useStoreReview'
import { HeaderTitle } from '../components/HeaderTitle'
import { useUnderLock } from '../components/UnderLock'
import { ReceivedOverlayHost } from '../components/ReceivedOverlayHost'
import { ReceiveScreen } from '../screens/ReceiveScreen'
import { SendScreen } from '../screens/SendScreen'
import { ScanScreen } from '../screens/ScanScreen'
import { ReceiptCheckScreen } from '../screens/ReceiptCheckScreen'
import { RedeemScreen } from '../screens/RedeemScreen'
import { LoginScreen } from '../screens/LoginScreen'
import { ConvertScreen } from '../screens/ConvertScreen'
import { AssetDetailScreen } from '../screens/AssetDetailScreen'
import { AssetHistoryScreen } from '../screens/AssetHistoryScreen'
import { AddAssetScreen } from '../screens/AddAssetScreen'
import { NotificationsScreen } from '../screens/NotificationsScreen'
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen'
import { LanguageScreen } from '../screens/LanguageScreen'
import { AppearanceScreen } from '../screens/AppearanceScreen'
import { CurrencyScreen } from '../screens/CurrencyScreen'
import { StableBalanceScreen } from '../screens/StableBalanceScreen'
import { BatchScreen } from '../screens/BatchScreen'
import { UseMyDomainScreen } from '../screens/UseMyDomainScreen'
import { DomainScreen } from '../screens/DomainScreen'
import { DomainWalletsScreen } from '../screens/DomainWalletsScreen'
import { AuthorizeWalletScreen } from '../screens/AuthorizeWalletScreen'
import { DomainAccessRequestScreen } from '../screens/DomainAccessRequestScreen'
import { LnAddressScreen } from '../screens/LnAddressScreen'
import { ContactsScreen } from '../screens/ContactsScreen'
import { ContactEditScreen, contactEditTitleKey } from '../screens/ContactEditScreen'
import { MerchantIntroScreen } from '../screens/MerchantIntroScreen'
import { AllowancesScreen } from '../screens/AllowancesScreen'
import { AllowanceDetailScreen } from '../screens/AllowanceDetailScreen'
import { AllowanceChargeScreen } from '../screens/AllowanceChargeScreen'
import { AllowanceNewScreen } from '../screens/AllowanceNewScreen'
import { AllowanceReviewScreen } from '../screens/AllowanceReviewScreen'
import { AllowanceActivityScreen } from '../screens/AllowanceActivityScreen'
import { allowancesLive } from '../wallet/allowance'
import type { AllowanceDraftParam, AllowanceViewParam } from '../wallet/allowanceFormat'
import { ExplorersScreen } from '../screens/ExplorersScreen'
import { RefundDepositScreen } from '../screens/RefundDepositScreen'
import { EmergencyExitScreen } from '../screens/EmergencyExitScreen'
import { emergencyExitLive } from '../wallet/emergencyExit'
import type { ExitSelection } from '../wallet/exitPass'
import { RecoveryPhraseScreen } from '../screens/RecoveryPhraseScreen'
import { SupportScreen } from '../screens/SupportScreen'
import { LegalScreen } from '../screens/LegalScreen'
import { EditWalletScreen } from '../screens/EditWalletScreen'
import { DeleteDataScreen } from '../screens/DeleteDataScreen'
import { AdjustWalletPhotoScreen } from '../screens/AdjustWalletPhotoScreen'
import type { PhotoCrop } from '../wallet/photoCrop'
import type { SparkContact } from '../wallet/spark'
import { WalletsScreen } from '../screens/WalletsScreen'
import { AddWalletScreen } from '../screens/AddWalletScreen'
import { PinScreen } from '../screens/PinScreen'
import { PinSettingsScreen } from '../screens/PinSettingsScreen'
import { StreetProtectionScreen } from '../screens/StreetProtectionScreen'
import { StreetLimitScreen } from '../screens/StreetLimitScreen'
import {
  DecoyChangePinScreen,
  DecoyPinScreen,
  DecoyTurnOffScreen,
  DecoyTurnOnScreen,
  DecoyWalletScreen,
  SetPinPad,
} from '../screens/DecoyPinScreens'
import { FullSessionOnly, fullSessionOnly } from './fullSessionOnly'
import { BiometricsWaitNeeded, enableBiometricUnlock, getBiometryKind } from '../wallet/biometrics'
import { changeSessionPin } from '../wallet/decoy'
import { readGuard } from '../wallet/wordsGuard'
import type { WaitPhase } from '../wallet/securityWait'
import { GuardSkeleton, GuardUnreadable, SecurityWait } from '../screens/SecurityWait'
import { useAccent } from '../wallet/dollarMode'
import { palettes, type Palette } from '../theme'
import { ThemeScope, useColors, useTheme } from '../hooks/useTheme'

export type RootStackParamList = {
  Main: NavigatorScreenParams<{ Tabs: NavigatorScreenParams<HomeTabsParamList> }> | undefined
  // `assetId` uses the Home list id namespace, BITCOIN_ASSET_ID for Bitcoin and btkn for a token.
  Receive: { assetId?: string } | undefined
  // `picked` tells a second choice of one address from no choice at all, the screen being the same
  // one each time.
  Send: { destination?: string; contactName?: string; contactId?: string; assetId?: string; picked?: number } | undefined
  Redeem: { destination?: string } | undefined
  // A site's sign-in request (LUD-04), as scanned, pasted or opened.
  Login: { destination?: string } | undefined
  // `mode` diverts the result instead of routing a payment: 'token' returns the id to Add asset,
  // 'wallet' returns a wallet key to the authorise screen, 'spark' a Spark address to the new authorization,
  // 'receipt' opens the check of a receipt.
  Scan: { mode?: 'token' | 'wallet' | 'spark' | 'receipt'; domain?: string } | undefined
  // A receipt as readReceiptText read it. Each one is a route of its own, put in the camera's place.
  ReceiptCheck: { invoice: string; preimage: string }
  Convert: undefined
  Notifications: undefined
  NotificationSettings: undefined
  Language: undefined
  Appearance: undefined
  Currency: undefined
  StableBalance: undefined
  Batch: { assetId: string }
  // `choose` opens the sheet that picks a name, for a screen that sends the owner here to choose one.
  LnAddress: { choose?: boolean } | undefined
  Contacts: { pick?: boolean } | undefined
  // The contact to edit, as the list read it; none adds one. `photo` is what the adjust step returns.
  ContactEdit: { contact?: SparkContact; photo?: { uri: string; crop: PhotoCrop } } | undefined
  Explorers: undefined
  MerchantIntro: undefined
  Allowances: undefined
  // The view as the list read it, amounts as decimal strings since params are serialized, and when
  // that list's read started, absent for a view no list read.
  AllowanceDetail: { view: AllowanceViewParam; readAt?: number }
  AllowanceActivity: undefined
  // An allowance granted to this wallet, to charge under, in the same shape as AllowanceDetail's.
  AllowanceCharge: { view: AllowanceViewParam }
  // A Spark address the camera read, with the moment it was picked so the same address read twice still
  // lands in the field.
  AllowanceNew: { scanned?: string; picked?: number } | undefined
  // The draft the form read, amounts and expiry as decimal strings since params are serialized.
  AllowanceReview: { draft: AllowanceDraftParam }
  RefundDeposit: { txid: string; vout: number }
  EmergencyExit: { selection: ExitSelection }
  RecoveryPhrase: undefined
  Support: undefined
  Legal: undefined
  PinSettings: undefined
  StreetProtection: undefined
  StreetLimit: undefined
  SetPin: undefined
  ChangePin: undefined
  EnableBiometrics: undefined
  // The decoy PIN's settings once it is on. `failed` is when a change made from them could not be saved.
  // `refused` names the decoy save's refusal (DecoyPinScreens.tsx), shown in place of the plain failure.
  DecoyPin: { failed?: number; refused?: 'needsConnection' | 'needsNotificationService' } | undefined
  DecoyTurnOn: undefined
  DecoyWallet: undefined
  DecoyChangePin: undefined
  DecoyTurnOff: undefined
  // `photo` is a photo the adjust step returns, with the square of it the avatar shows.
  EditWallet: { photo?: { uri: string; crop: PhotoCrop } } | undefined
  // The picker's copy, with the size it reported for it. `returnTo` is the screen that opened it, the
  // wallet's by default.
  AdjustWalletPhoto: { uri: string; width: number; height: number; returnTo?: 'EditWallet' | 'ContactEdit' }
  // `thenRemove` names the wallet to remove once Voltz holds the deletion request for it.
  DeleteData: { thenRemove?: string } | undefined
  Wallets: undefined
  AddWallet: undefined
  // `name` rides along so the header title is right on the first frame instead of after the load.
  AssetDetail: { assetId: string; name: string }
  AssetHistory: { assetId: string }
  AddAsset: { scanned?: string } | undefined
  DomainWallets: { domain: string }
  AuthorizeWallet: { domain: string; scanned?: string }
  Domain: undefined
  DomainAccessRequest: undefined
  // `renew` names the domain whose year is being bought again. Present, the screen opens straight at
  // the payment: the domain is already known, so asking for it again would be a press spent on
  // something the app can answer itself.
  UseMyDomain: { renew?: string } | undefined
}

const Stack = createNativeStackNavigator<RootStackParamList>()

// How far from the edge a finger may be when iOS takes its drag for the swipe back. The system asks once the
// finger has moved about 10pt, so a drag that starts on the chart, 40pt in, is already past it.
const EDGE_SWIPE = 48

// Adding a wallet would bring another wallet into the decoy session, so only the full session opens it.
export const AddWalletRoute = fullSessionOnly(AddWalletScreen)

// Distinct keys force a fresh mount, since a reused instance carries the six filled dots over. The current
// PIN is the session's own: the real one in the full session, the decoy one in the decoy session, whose
// Change PIN changes the decoy PIN alone (wallet/decoy.ts, changeSessionPin).
export function ChangePinFlow({ onDone }: { onDone: (pin: string) => void | Promise<void> }): React.JSX.Element {
  const { t } = useTranslation()
  const [verified, setVerified] = React.useState(false)
  if (!verified) {
    return <PinScreen key="verify" mode="enter" biometrics={false} accept="session" onDone={() => setVerified(true)} />
  }
  return (
    <SetPinPad
      key="set"
      setup="change"
      refusal={t('decoy.sameAsDecoy')}
      onDone={async pin => {
        await onDone(pin)
      }}
    />
  )
}

// The typed PIN is what gets stored behind the biometric gate, so the keypad is forced. On Android the
// write raises the system prompt, worded here as the first-run offer words it, or the library shows
// its own English default. A cancelled or failed prompt stores nothing and leaves like a success: the
// PIN settings read the switch again on focus, so it shows off.
//
// Once biometric unlock has been on in this install, turning it on again goes through the security
// wait first, and the write itself checks that the window is open (wallet/biometrics.ts). `onWaiting`
// says when the wait, not the keypad, is on screen, so the header can name the step.
type EnableGate = { step: 'checking' } | { step: 'unreadable' } | { step: 'pin' } | { step: 'wait'; wait: WaitPhase }

export function EnableBiometricsFlow({
  onDone,
  onWaiting,
}: {
  onDone: () => void
  onWaiting?: (waiting: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [gate, setGate] = React.useState<EnableGate>({ step: 'checking' })
  // Only the latest read of the guard lands.
  const checks = React.useRef(0)
  const check = React.useCallback(() => {
    const read = ++checks.current
    setGate({ step: 'checking' })
    readGuard().then(
      guard => {
        if (read === checks.current) {
          setGate(guard.kind === 'pin' || guard.wait.phase === 'open' ? { step: 'pin' } : { step: 'wait', wait: guard.wait })
        }
      },
      (err: unknown) => {
        console.warn(`biometric guard not read: ${(err as Error)?.message ?? String(err)}`)
        if (read === checks.current) {
          setGate({ step: 'unreadable' })
        }
      },
    )
  }, [])
  React.useEffect(check, [check])
  const waiting = gate.step === 'wait' || gate.step === 'unreadable'
  React.useEffect(() => onWaiting?.(waiting), [onWaiting, waiting])

  switch (gate.step) {
    case 'checking':
      return <GuardSkeleton />
    case 'unreadable':
      return <GuardUnreadable message={t('securityWait.biometricReadFailed')} onRetry={check} />
    case 'wait':
      return <SecurityWait purpose="biometric" wait={gate.wait} onOpen={check} onUnreadable={check} />
    case 'pin':
      return (
        <PinScreen
          mode="enter"
          biometrics={false}
          onDone={async pin => {
            const kind = await getBiometryKind().catch(() => null)
            try {
              await enableBiometricUnlock(pin, {
                title: t(kind === 'face' ? 'biometricOffer.confirmFace' : 'biometricOffer.confirmFingerprint'),
                cancel: t('common.cancel'),
              })
            } catch (err) {
              // The window closed between the read and the write: the wait shows again, and says so.
              if (err instanceof BiometricsWaitNeeded) {
                check()
                return
              }
            }
            onDone()
          }}
        />
      )
  }
}

// React Navigation's theme, from the palette in front and the accent of the wallet mode.
function navThemeFor(colors: Palette, accent: string, dark: boolean): typeof DefaultTheme {
  return {
    ...DefaultTheme,
    dark,
    colors: {
      ...DefaultTheme.colors,
      background: colors.background,
      card: colors.background,
      text: colors.text,
      // The tab bar and a header draw an edge in this colour by default, and the app draws none.
      border: 'transparent',
      primary: accent,
    },
  }
}

// The route's title, drawn by the app's text so it follows the system text size. Outside the
// navigator, so the header gets the same function on every render.
const renderHeaderTitle = ({ children }: { children: string }) => <HeaderTitle>{children}</HeaderTitle>

// The camera's header, dark in either theme like the camera under it (ScanScreen).
const renderDarkHeaderTitle = ({ children }: { children: string }) => (
  <ThemeScope name="dark">
    <HeaderTitle>{children}</HeaderTitle>
  </ThemeScope>
)
const darkScreenOptions = {
  headerStyle: { backgroundColor: palettes.dark.background },
  headerTintColor: palettes.dark.text,
  headerTitle: renderDarkHeaderTitle,
  contentStyle: { backgroundColor: palettes.dark.background },
}

export function RootNavigator(): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const navRef = useNavigationContainerRef<RootStackParamList>()
  const { accent } = useAccent()
  const { name: themeName } = useTheme()
  const theme = useMemo(
    () => navThemeFor(colors, accent, themeName === 'dark'),
    [colors, accent, themeName],
  )

  // A payment fulfils the invoice on screen, so only Receive has nothing left to show. Back to the Main
  // beneath, since this runs on every payment and a pushed one would pile up under Home.
  const leaveReceiveForHome = () => {
    if (navRef.isReady() && navRef.getCurrentRoute()?.name === 'Receive') {
      navRef.dispatch(backToHomeTab())
    }
  }
  const storeReview = useStoreReview(navRef)
  const receivedClosed = () => {
    leaveReceiveForHome()
    storeReview.closed()
  }

  // This lives only while the navigator is mounted, so App.tsx replays earlier URLs into it.
  const pendingDeeplink = React.useRef<string | null>(null)
  // A site's sign-in code goes to its own screen, not through Send, whose checks are about funds.
  const openDeeplink = React.useCallback(
    (destination: string) => {
      if (isLnurlAuthText(destination)) {
        navRef.navigate('Login', { destination })
      } else {
        navRef.navigate('Send', { destination })
      }
    },
    [navRef],
  )
  const goToLink = React.useCallback(
    (destination: string) => {
      if (navRef.isReady()) {
        openDeeplink(destination)
      } else {
        pendingDeeplink.current = destination
      }
    },
    [navRef, openDeeplink],
  )
  // Send reads the destination over the network as it opens, and Login names a site to sign in to, so a
  // link that arrives under the PIN, or on a return whose lock is still being decided, waits in
  // deeplink.ts and reaches Send or Login once, after the unlock.
  const underLock = useUnderLock()
  React.useEffect(() => {
    if (underLock) {
      return
    }
    setDeeplinkHandler(goToLink)
    releaseDeeplinksAfterUnlock()
    return () => setDeeplinkHandler(null)
  }, [goToLink, underLock])

  // A tapped notification needs the same stash for the same reason. The destination is one of the
  // words in the pushRoute table, never a field off the wire, which is what keeps navigate() out of
  // reach of whoever can deliver a message to this device.
  const pendingPush = React.useRef<PushDestination | null>(null)
  const goToPushDestination = React.useCallback(
    (destination: PushDestination) => {
      if (navRef.isReady()) {
        navRef.navigate(destination)
      } else {
        pendingPush.current = destination
      }
    },
    [navRef],
  )
  // What a tap needs to switch to another wallet of the session first (pushRoute.ts). The screen in front
  // when the tap came is the one the person must still be on, read by its route key; before the container
  // is ready nobody has moved anywhere.
  const tapSteps = React.useCallback((): TapSteps => {
    const here = (): string | null => (navRef.isReady() ? navRef.getCurrentRoute()?.key ?? null : null)
    let first = here()
    return {
      moved: () => {
        const now = here()
        first = first ?? now
        return now !== first
      },
      busy: sparkBusy,
      switchTo: switchWalletAndConnect,
      open: goToPushDestination,
    }
  }, [navRef, goToPushDestination])
  React.useEffect(() => {
    setPushHandler((tap: PushTap) => {
      followPushTap(tap, tapSteps()).catch(() => undefined)
    })
    return () => setPushHandler(null)
  }, [tapSteps])

  // The same message the system would have drawn had the app been away. It is shown here rather
  // than by a screen because it can arrive on any of them, and because this is where the tap
  // already lands: both roads end at goToPushDestination, so nothing off the wire names a screen.
  const [notice, setNotice] = React.useState<ForegroundNoticeData | null>(null)
  React.useEffect(() => {
    setForegroundNoticeHandler(setNotice)
    return () => setForegroundNoticeHandler(null)
  }, [])

  // The end of a send the confirm screen left on the way.
  useSettledSendNotice(setNotice)

  // The card's line for another wallet of the session. Every unnamed wallet shares the default label, so
  // one is named by its fingerprint, as the drawer tells them apart.
  const noticeWallet = notice?.wallet
  const walletLine =
    noticeWallet === undefined
      ? undefined
      : noticeWallet.name !== null
        ? t('notifications.inWallet', { wallet: noticeWallet.name })
        : t('notifications.inUnnamedWallet', { fingerprint: formatFingerprint(noticeWallet.fingerprint) })

  const pushedScreenOptions = {
    headerShown: true,
    headerStyle: { backgroundColor: colors.background },
    headerShadowVisible: false,
    headerTintColor: colors.text,
    headerTitle: renderHeaderTitle,
    headerBackButtonDisplayMode: 'minimal' as const,
  }
  // For a screen that reads a sideways drag. From iOS 26 the swipe back starts anywhere on the screen by
  // default and wins the drag from JS, so there it may start only beside the edge. Never
  // `fullScreenGestureEnabled: false`, which on the iOS 26 simulator leaves no swipe back, the edge's included.
  const sidewaysDragOptions = { ...pushedScreenOptions, gestureResponseDistance: { end: EDGE_SWIPE } }

  return (
    <>
    <NavigationContainer
      ref={navRef}
      theme={theme}
      onReady={() => {
        if (pendingDeeplink.current !== null) {
          openDeeplink(pendingDeeplink.current)
          pendingDeeplink.current = null
        }
        if (pendingPush.current !== null) {
          navRef.navigate(pendingPush.current)
          pendingPush.current = null
        }
      }}>
      <Stack.Navigator
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        {/* Its header is hidden, but iOS names the back button of every screen pushed from here after
            this title, for VoiceOver and the long-press menu, and falls back to the route name. */}
        <Stack.Screen name="Main" component={AppDrawer} options={{ title: t('nav.home') }} />
        <Stack.Screen
          name="Receive"
          component={ReceiveScreen}
          options={{ ...pushedScreenOptions, title: t('receive.title') }}
        />
        <Stack.Screen
          name="Send"
          component={SendScreen}
          // The long-press back menu would jump past the review interception in usePreventRemove.
          options={{ ...pushedScreenOptions, title: t('send.title'), headerBackButtonMenuEnabled: false }}
        />
        <Stack.Screen
          name="Redeem"
          component={RedeemScreen}
          options={{ ...pushedScreenOptions, title: t('redeem.title') }}
        />
        <Stack.Screen
          name="Login"
          component={LoginScreen}
          getId={loginRouteId}
          options={{ ...pushedScreenOptions, title: t('login.title') }}
        />
        <Stack.Screen
          name="Scan"
          component={ScanScreen}
          options={{ ...pushedScreenOptions, ...darkScreenOptions, title: t('scan.title') }}
        />
        <Stack.Screen
          name="ReceiptCheck"
          component={ReceiptCheckScreen}
          options={{ ...pushedScreenOptions, title: t('receiptCheck.screenTitle') }}
        />
        <Stack.Screen
          name="Convert"
          component={ConvertScreen}
          options={{ ...pushedScreenOptions, title: t('convert.title') }}
        />
        <Stack.Screen
          name="AssetDetail"
          component={AssetDetailScreen}
          options={({ route }) => ({ ...sidewaysDragOptions, title: route.params.name })}
        />
        <Stack.Screen
          name="AssetHistory"
          component={AssetHistoryScreen}
          options={{ ...pushedScreenOptions, title: t('asset.activity') }}
        />
        <Stack.Screen
          name="AddAsset"
          component={AddAssetScreen}
          options={{ ...pushedScreenOptions, title: t('addAsset.title') }}
        />
        <Stack.Screen
          name="Notifications"
          component={NotificationsScreen}
          options={{ ...pushedScreenOptions, title: t('notifications.title') }}
        />
        <Stack.Screen
          name="NotificationSettings"
          component={NotificationSettingsScreen}
          options={{ ...pushedScreenOptions, title: t('notifications.settingsTitle') }}
        />
        <Stack.Screen
          name="Language"
          component={LanguageScreen}
          options={{ ...pushedScreenOptions, title: t('settings.language') }}
        />
        <Stack.Screen
          name="Appearance"
          component={AppearanceScreen}
          options={{ ...pushedScreenOptions, title: t('settings.appearance') }}
        />
        <Stack.Screen
          name="Currency"
          component={CurrencyScreen}
          options={{ ...pushedScreenOptions, title: t('settings.currency') }}
        />
        <Stack.Screen
          name="StableBalance"
          component={StableBalanceScreen}
          options={{ ...pushedScreenOptions, title: t('stable.title') }}
        />
        <Stack.Screen
          name="Batch"
          component={BatchScreen}
          options={{ ...pushedScreenOptions, title: t('batch.title') }}
        />
        <Stack.Screen
          name="LnAddress"
          component={LnAddressScreen}
          options={{ ...pushedScreenOptions, title: t('settings.lnAddress') }}
        />
        <Stack.Screen
          name="Domain"
          component={DomainScreen}
          options={{ ...pushedScreenOptions, title: t('domain.hub') }}
        />
        <Stack.Screen
          name="DomainWallets"
          component={DomainWalletsScreen}
          options={{ ...pushedScreenOptions, title: t('domain.allowed') }}
        />
        <Stack.Screen
          name="AuthorizeWallet"
          component={AuthorizeWalletScreen}
          options={{ ...pushedScreenOptions, title: t('domain.authorizeWallet') }}
        />
        <Stack.Screen
          name="UseMyDomain"
          component={UseMyDomainScreen}
          options={{ ...pushedScreenOptions, title: t('useDomain.entry') }}
        />
        <Stack.Screen
          name="DomainAccessRequest"
          component={DomainAccessRequestScreen}
          options={{ ...pushedScreenOptions, title: t('domain.request') }}
        />
        <Stack.Screen
          name="Contacts"
          component={ContactsScreen}
          options={{ ...pushedScreenOptions, title: t('contacts.title') }}
        />
        <Stack.Screen
          name="ContactEdit"
          component={ContactEditScreen}
          options={({ route }) => ({ ...pushedScreenOptions, title: t(contactEditTitleKey(route.params)) })}
        />
        {/* The title is the screen's own, above what the mode does. */}
        <Stack.Screen
          name="MerchantIntro"
          component={MerchantIntroScreen}
          options={{ ...pushedScreenOptions, title: '' }}
        />
        {/* Registered only while the switch is on (I21); each screen draws its own title. */}
        {allowancesLive() && (
          <>
            <Stack.Screen name="Allowances" component={AllowancesScreen} options={{ ...pushedScreenOptions, title: '' }} />
            <Stack.Screen
              name="AllowanceDetail"
              component={AllowanceDetailScreen}
              options={{ ...pushedScreenOptions, title: '' }}
            />
            <Stack.Screen
              name="AllowanceActivity"
              component={AllowanceActivityScreen}
              options={{ ...pushedScreenOptions, title: '' }}
            />
            <Stack.Screen name="AllowanceNew" component={AllowanceNewScreen} options={{ ...pushedScreenOptions, title: '' }} />
            <Stack.Screen
              name="AllowanceReview"
              component={AllowanceReviewScreen}
              options={{ ...pushedScreenOptions, title: '' }}
            />
            <Stack.Screen
              name="AllowanceCharge"
              component={AllowanceChargeScreen}
              options={{ ...pushedScreenOptions, title: '' }}
            />
          </>
        )}
        <Stack.Screen
          name="Explorers"
          component={ExplorersScreen}
          options={{ ...pushedScreenOptions, title: t('explorers.title') }}
        />
        <Stack.Screen
          name="RefundDeposit"
          component={RefundDepositScreen}
          options={{ ...pushedScreenOptions, title: t('deposits.refundTitle') }}
        />
        {emergencyExitLive() && (
          <Stack.Screen
            name="EmergencyExit"
            component={EmergencyExitScreen}
            options={{ ...pushedScreenOptions, title: t('emergencyExit.title') }}
          />
        )}
        <Stack.Screen
          name="RecoveryPhrase"
          component={RecoveryPhraseScreen}
          options={{ ...pushedScreenOptions, title: t('settings.recoveryPhrase') }}
        />
        <Stack.Screen
          name="Support"
          component={SupportScreen}
          options={{ ...pushedScreenOptions, title: t('settings.support') }}
        />
        <Stack.Screen
          name="Legal"
          component={LegalScreen}
          options={{ ...pushedScreenOptions, title: t('settings.legal') }}
        />
        <Stack.Screen
          name="EditWallet"
          component={EditWalletScreen}
          options={{ ...pushedScreenOptions, title: t('editWallet.title') }}
        />
        <Stack.Screen
          name="AdjustWalletPhoto"
          component={AdjustWalletPhotoScreen}
          options={{ ...sidewaysDragOptions, title: t('adjustPhoto.title') }}
        />
        <Stack.Screen
          name="DeleteData"
          component={DeleteDataScreen}
          options={{ ...pushedScreenOptions, title: t('deleteData.title') }}
        />
        <Stack.Screen
          name="Wallets"
          component={WalletsScreen}
          options={{ ...pushedScreenOptions, title: t('wallets.title') }}
        />
        <Stack.Screen
          name="AddWallet"
          component={AddWalletRoute}
          // The iOS long-press back menu would jump past the stage interception in usePreventRemove.
          options={{ ...pushedScreenOptions, title: t('addWallet.title'), headerBackButtonMenuEnabled: false }}
        />
        <Stack.Screen
          name="PinSettings"
          component={PinSettingsScreen}
          options={{ ...pushedScreenOptions, title: t('settings.pin') }}
        />
        <Stack.Screen
          name="StreetProtection"
          component={StreetProtectionScreen}
          options={{ ...pushedScreenOptions, title: t('street.title') }}
        />
        <Stack.Screen
          name="StreetLimit"
          component={StreetLimitScreen}
          options={{ ...pushedScreenOptions, title: t('street.limitLabel') }}
        />
        <Stack.Screen name="SetPin" options={{ ...pushedScreenOptions, title: t('settings.setPin') }}>
          {({ navigation }) => (
            <SetPinPad
              setup="create"
              refusal={t('decoy.sameAsDecoy')}
              onDone={async pin => {
                await changeSessionPin(pin)
                navigation.goBack()
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="ChangePin" options={{ ...pushedScreenOptions, title: t('settings.changePin') }}>
          {({ navigation }) => (
            <ChangePinFlow
              onDone={async pin => {
                await changeSessionPin(pin)
                navigation.goBack()
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen
          name="EnableBiometrics"
          options={{ ...pushedScreenOptions, title: t('settings.biometricTitle') }}>
          {({ navigation }) => (
            <FullSessionOnly>
              <EnableBiometricsFlow
                onDone={() => navigation.goBack()}
                onWaiting={waiting =>
                  navigation.setOptions({ title: t(waiting ? 'settings.biometric' : 'settings.biometricTitle') })
                }
              />
            </FullSessionOnly>
          )}
        </Stack.Screen>
        <Stack.Screen
          name="DecoyPin"
          component={DecoyPinScreen}
          options={{ ...pushedScreenOptions, title: t('decoy.title') }}
        />
        <Stack.Screen
          name="DecoyTurnOn"
          component={DecoyTurnOnScreen}
          options={{ ...pushedScreenOptions, title: t('decoy.title') }}
        />
        <Stack.Screen
          name="DecoyWallet"
          component={DecoyWalletScreen}
          options={{ ...pushedScreenOptions, title: t('decoy.title') }}
        />
        <Stack.Screen
          name="DecoyChangePin"
          component={DecoyChangePinScreen}
          options={{ ...pushedScreenOptions, title: t('decoy.title') }}
        />
        <Stack.Screen
          name="DecoyTurnOff"
          component={DecoyTurnOffScreen}
          options={{ ...pushedScreenOptions, title: t('decoy.title') }}
        />
      </Stack.Navigator>
    </NavigationContainer>
    <ReceivedOverlayHost onAnnounced={storeReview.announced} onDismiss={receivedClosed} />
    {notice && (
      <ForegroundNotice
        title={notice.title}
        body={notice.body}
        walletLine={walletLine}
        onPress={() => {
          setNotice(null)
          followNoticeTap(notice, tapSteps()).catch(() => undefined)
        }}
        onDismiss={() => setNotice(null)}
      />
    )}
    </>
  )
}
