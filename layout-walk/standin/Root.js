// The walk's root. It reads which screen this launch draws, writes the state, renders the app as it is and
// then opens the screen by its route. What it cannot do it says on screen, so the photo's check fails
// instead of passing on another screen.
import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { DrawerActions } from '@react-navigation/native'
import App from '../../App'
import { OrdinaryScreen } from '../../src/components/SecretScreen'
import { sparkSyncState } from '../../src/wallet/spark'
import { Metrics } from './Metrics'
import { receiptParams } from './receipts'
import { TypeSizes } from './TypeSizes'
import { seedState } from './seed'
import { readScreen, walk } from './walk'

const OPEN_LIMIT_MS = 20000
const POLL_MS = 50

async function until(ready, what) {
  const limit = Date.now() + OPEN_LIMIT_MS
  while (!ready()) {
    if (Date.now() > limit) {
      throw new Error(what)
    }
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
}

async function open(screen) {
  if (!screen.open) {
    return
  }
  await until(() => walk.nav?.isReady(), 'the navigator never came up')
  // Home starts the connection when it mounts. A route opened before that connection has synced draws its
  // refusal ("Still connecting", "Could not generate"), and a tap cannot come that early.
  await until(() => sparkSyncState() === 'synced', 'the stand-in wallet never synced')
  if (screen.open.drawer) {
    walk.nav.dispatch(DrawerActions.openDrawer())
    return
  }
  const params = screen.open.route === 'ReceiptCheck' ? receiptParams(screen.receipt) : screen.open.params
  walk.nav.navigate(screen.open.route, params)
}

export default function Root() {
  const [step, setStep] = useState({ kind: 'seeding' })
  useEffect(() => {
    readScreen()
      .then(async screen => {
        await seedState(screen)
        setStep({ kind: ['metrics', 'type'].includes(screen.boot) ? screen.boot : 'app' })
        await open(screen)
      })
      .catch(err => setStep({ kind: 'failed', why: String(err?.stack ?? err) }))
  }, [])

  switch (step.kind) {
    case 'metrics':
      return (
        <>
          <Metrics />
          <OrdinaryScreen />
        </>
      )
    case 'type':
      return (
        <>
          <TypeSizes />
          <OrdinaryScreen />
        </>
      )
    case 'app':
      // Android keeps the window out of screenshots until this view is up, and the app draws it only past
      // the lock.
      return (
        <>
          <App />
          <OrdinaryScreen />
        </>
      )
    case 'failed':
      return (
        <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#7a0000' }}>
          <Text style={{ color: '#ffffff' }}>{`WALK FAILED ${step.why}`}</Text>
          <OrdinaryScreen />
        </View>
      )
    default:
      return null
  }
}
