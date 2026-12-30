// Android refuses a screenshot of the PIN pad through the native view this module draws. The walk types no
// real PIN and opens no screen with words, so here the wrapper is a plain View with the same style.
import React from 'react'
import { View } from 'react-native'

export { OrdinaryScreen } from '../../src/components/SecretScreen'

export function SecretScreen({ children }) {
  return <View style={{ flex: 1 }}>{children}</View>
}
