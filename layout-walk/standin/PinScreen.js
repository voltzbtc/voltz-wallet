// The lock the app draws at launch. The walk's PIN screen is the real one; every other screen passes it by
// the way a biometric unlock does, with no key typed.
import React, { useEffect } from 'react'
import { PinScreen as RealPinScreen } from '../../src/screens/PinScreen'
import { walk } from './walk'

export function PinScreen(props) {
  if (props.mode !== 'enter' || walk.screen.boot === 'pin') {
    return <RealPinScreen {...props} />
  }
  return <PassedBy onDone={props.onDone} />
}

function PassedBy({ onDone }) {
  useEffect(() => {
    onDone('')
    // Once per lock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}
