import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BackHandler, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { usePreventRemove, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
  SparkSignerMoved,
  onSparkConnected,
  sparkForgetLnurlAuth,
  sparkLnurlAuth,
  sparkParseLnurlAuth,
  type SparkLnurlAuth,
} from '../wallet/spark'
import { SIGNED_IN_SETTLE_MS, type LnurlAuthAction } from '../wallet/lnurlAuth'
import { loadRegistry } from '../wallet/walletRegistry'
import { loadWalletMeta } from '../wallet/walletMeta'
import { resolveWalletDisplay } from '../wallet/walletIdentity'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { SignInFacts, SignInHead, SignInSkeleton, type SignInWalletDisplay } from '../components/SignInTarget'
import { SuccessMark } from '../components/SuccessMark'
import { GradientButton } from '../components/GradientButton'
import { ErrorBox } from '../components/ErrorBox'
import { Skeleton } from '../components/Skeleton'
import { radius, rhythm, space, touch } from '../theme'

type Nav = NativeStackNavigationProp<RootStackParamList, 'Login'>

// The screen waits for a connection and the read, names the site with nothing signed, holds the one
// call while it is out, and ends on one of four answers, of which only `done` says signed in.
type Phase = 'reading' | 'ready' | 'signing' | 'done' | 'refused' | 'unconfirmed' | 'unreadable'

const ACTION: Record<LnurlAuthAction, string> = {
  login: 'login.actionLogin',
  register: 'login.actionRegister',
  link: 'login.actionLink',
  auth: 'login.actionAuth',
}

const DONE: Record<LnurlAuthAction, string> = {
  login: 'login.doneLogin',
  register: 'login.doneRegister',
  link: 'login.doneLink',
  auth: 'login.doneAuth',
}

// The wallet that signs, named only when there is more than one: with one, there is no other account
// it could be. A list that cannot be read names none, since the screen cannot tell which it would be.
async function signerDisplay(walletId: string, fallbackName: string): Promise<SignInWalletDisplay | null> {
  const reg = await loadRegistry()
  const entry = reg.wallets.find(w => w.id === walletId)
  if (reg.wallets.length < 2 || !entry) {
    return null
  }
  const d = resolveWalletDisplay(entry.fingerprint, await loadWalletMeta(entry.fingerprint), fallbackName)
  return { name: d.name, color: d.color, imagePath: d.imagePath, imageCrop: d.imageCrop, monogram: d.monogram }
}

// A site's sign-in (LUD-04). The read asks the site nothing; one tap signs the site's challenge with the
// key the SDK derives for its domain, and the call goes from the device to the site, past no server of
// Voltz. Nothing is kept: no list of sites, no remembered consent.
export function LoginScreen(): React.JSX.Element {
  const route = useRoute<RouteProp<RootStackParamList, 'Login'>>()
  const destination = route.params?.destination
  // Each code is its own route (loginRouteId), and should new params ever reach this one, the flow
  // starts over rather than carry one site's tap, handle or answer onto another.
  return <LoginFlow key={destination ?? ''} destination={destination} />
}

function LoginFlow({ destination }: { destination: string | undefined }): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()

  const [phase, setPhase] = useState<Phase>('reading')
  const [request, setRequest] = useState<SparkLnurlAuth | null>(null)
  const [wallet, setWallet] = useState<SignInWalletDisplay | null>(null)
  // Bumped to read again: a new connection, or a tap the SDK never got because the signer moved.
  const [reads, setReads] = useState(0)
  const mounted = useRef(true)
  const handle = useRef<string | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (handle.current) {
        sparkForgetLnurlAuth(handle.current)
      }
    }
  }, [])

  const readAgain = useCallback(() => {
    if (handle.current) {
      sparkForgetLnurlAuth(handle.current)
      handle.current = null
    }
    setRequest(null)
    setWallet(null)
    setPhase('reading')
    setReads(n => n + 1)
  }, [])

  // Each connection is one wallet, so a connection that lands after the read may name another signer.
  // It is read again while nothing is signed; once the call is out, the tap's own check decides. A read
  // that found no connection waits here for the first one.
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const waitingForConnection = useRef(false)
  useEffect(
    () =>
      onSparkConnected(() => {
        if (phaseRef.current === 'ready') {
          readAgain()
        } else if (waitingForConnection.current) {
          waitingForConnection.current = false
          setReads(n => n + 1)
        }
      }),
    [readAgain],
  )

  useEffect(() => {
    if (!destination) {
      setPhase('unreadable')
      return
    }
    let alive = true
    sparkParseLnurlAuth(destination)
      .then(async read => {
        const display = await signerDisplay(read.walletId, t('drawer.walletName')).catch(() => null)
        if (!alive) {
          sparkForgetLnurlAuth(read.handle)
          return
        }
        handle.current = read.handle
        setRequest(read)
        setWallet(display)
        setPhase('ready')
      })
      .catch((cause: unknown) => {
        if (!alive) {
          return
        }
        // A connection replaced during the read is live now, so the read starts over on it. With none
        // yet, the first one to land starts it.
        if (cause instanceof SparkSignerMoved) {
          setReads(n => n + 1)
          return
        }
        if ((cause as Error)?.message === 'spark not connected') {
          waitingForConnection.current = true
          return
        }
        setPhase('unreadable')
      })
    return () => {
      alive = false
    }
  }, [destination, reads, t])

  // Two taps can land in one frame, before the render that disables the button, and both see `ready`,
  // so the latch is a ref the first tap sets.
  const tapped = useRef(false)
  async function signIn() {
    if (phase !== 'ready' || !request || tapped.current) {
      return
    }
    tapped.current = true
    setPhase('signing')
    handle.current = null
    const started = Date.now()
    let outcome: 'ok' | 'refused' | 'unconfirmed'
    try {
      outcome = await sparkLnurlAuth(request.handle)
    } catch {
      // Thrown only before the SDK was called, so nothing reached the site: read again and let the
      // person look and tap once more.
      if (mounted.current) {
        tapped.current = false
        readAgain()
      }
      return
    }
    // A site updates its own page a moment after it answers, so success waits out a short floor, as
    // Phoenix does, and the browser already shows the person signed in when the wallet says so.
    const left = SIGNED_IN_SETTLE_MS - (Date.now() - started)
    if (outcome === 'ok' && left > 0) {
      await new Promise(resolve => setTimeout(resolve, left))
    }
    if (!mounted.current) {
      return
    }
    setPhase(outcome === 'ok' ? 'done' : outcome)
  }

  // The call cannot be taken back once out, so the screen stays until it answers, and from then on
  // Done is the one way out: the header's back and the swipe go, and Android's back does what Done does
  // rather than step back to the camera or the field the code came from.
  const signing = phase === 'signing'
  const answered = phase === 'done' || phase === 'refused' || phase === 'unconfirmed'
  const sent = signing || answered
  usePreventRemove(signing, () => undefined)
  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: !sent, headerBackVisible: !sent })
  }, [navigation, sent])

  const finish = useCallback(() => navigation.popToTop(), [navigation])
  // BackHandler's listeners are global and the last one added answers first, ahead of the navigator's,
  // which already serves whichever screen is in front. So the press is this screen's only while it is in
  // front; under a second sign-in, or a Send opened by a link, it is left to the navigator.
  useEffect(() => {
    if (!answered) {
      return
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) {
        return false
      }
      finish()
      return true
    })
    return () => sub.remove()
  }, [answered, finish, navigation])
  const footer = (action: React.ReactNode) => <View style={styles.footer}>{action}</View>
  const doneButton = footer(<GradientButton label={t('login.done')} onPress={finish} />)

  if (phase === 'done' && request) {
    return (
      <Screen key="done" scroll layout="center" footer={doneButton}>
        <View style={styles.done}>
          <SuccessMark />
          <ScreenTitle
            centered
            title={t(DONE[request.action])}
            subtitle={t('login.doneBody', { domain: request.domain })}
          />
        </View>
      </Screen>
    )
  }

  if (phase === 'unreadable') {
    return (
      <Screen key="unreadable" scroll layout="center" footer={doneButton}>
        <View style={styles.stack}>
          <SignInHead tone="danger" />
          <ErrorBox message={t('login.unreadable')} />
        </View>
      </Screen>
    )
  }

  if ((phase === 'refused' || phase === 'unconfirmed') && request) {
    return (
      <Screen key="refused" scroll layout="center" footer={doneButton}>
        <View style={styles.stack}>
          <SignInHead action={request.action} domain={request.domain} asking={false} tone="danger" />
          <ErrorBox message={t(`login.${phase}`, { domain: request.domain })} />
        </View>
      </Screen>
    )
  }

  return (
    <Screen
      key="asking"
      scroll
      layout="center"
      footer={footer(
        request ? (
          <GradientButton label={t(ACTION[request.action])} onPress={signIn} loading={signing} />
        ) : (
          <Skeleton height={touch.action} borderRadius={radius.md} />
        ),
      )}>
      {request ? (
        <View style={styles.stack}>
          <SignInHead action={request.action} domain={request.domain} />
          <SignInFacts domain={request.domain} wallet={wallet} />
        </View>
      ) : (
        <View style={styles.stack}>
          <SignInSkeleton />
        </View>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  // The site and what it gets, at the space between two sections.
  stack: {
    alignSelf: 'stretch',
    gap: rhythm.section,
  },
  // The mark above the title, at the space a title keeps from what follows it.
  done: {
    alignItems: 'center',
    gap: rhythm.titleToContent,
  },
  footer: {
    padding: space.xl,
  },
})
