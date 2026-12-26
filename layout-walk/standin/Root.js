// The walk's root. It reads which screen this launch draws, writes the state, renders the app as it is and
// then opens the screen by its route. What it cannot do it says on screen, so the photo's check fails
// instead of passing on another screen.
import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { DrawerActions } from '@react-navigation/native'
import App from '../../App'
import { OrdinaryScreen } from '../../src/components/SecretScreen'
import { Metrics } from './Metrics'
import { seedState } from './seed'
import { readScreen, walk } from './walk'

const OPEN_LIMIT_MS = 20000
const POLL_MS = 50

async function open(screen) {
  if (!screen.open) {
    return
  }
  const until = Date.now() + OPEN_LIMIT_MS
  while (!walk.nav?.isReady()) {
    if (Date.now() > until) {
      throw new Error('the navigator never came up')
    }
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  if (screen.open.drawer) {
    walk.nav.dispatch(DrawerActions.openDrawer())
    return
  }
  walk.nav.navigate(screen.open.route, screen.open.params)
}

export default function Root() {
  const [step, setStep] = useState({ kind: 'seeding' })
  useEffect(() => {
    readScreen()
      .then(async screen => {
        await seedState(screen)
        setStep({ kind: screen.boot === 'metrics' ? 'metrics' : 'app' })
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
