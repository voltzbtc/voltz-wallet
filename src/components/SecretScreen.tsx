import React from 'react'
import { Platform, requireNativeComponent, StyleSheet, type ViewProps } from 'react-native'

// Android alone has the two views (privacy/SecureViews.kt), since iOS can report a screenshot but not
// stop one.
const onAndroid = Platform.OS === 'android'
const SecretView = onAndroid ? requireNativeComponent<ViewProps>('VoltzSecretView') : null
const OrdinaryView = onAndroid ? requireNativeComponent<ViewProps>('VoltzOrdinaryView') : null

// Wraps a screen that draws or takes the recovery words, a passphrase or a PIN. On Android no
// screenshot, recording or recents thumbnail shows the window from before the first frame of it until
// after the last, its exit transition included. The native view decides by being attached, so nothing
// here waits on an answer.
//
// The secret goes inside it, never beside it: an ancestor is attached whenever anything in it is drawn.
// __tests__/secretScreens.test.tsx works out from the source which screens need it.
export function SecretScreen({ children }: { children: React.ReactNode }): React.JSX.Element {
  return SecretView === null ? <>{children}</> : <SecretView style={styles.fill}>{children}</SecretView>
}

// Says that the app has an ordinary screen up, which is what lets Android take a screenshot of it. Until
// one is mounted the window stays secure, so a boot, a reload or a JS that never starts shows nothing.
// A SecretScreen anywhere in the window outranks it.
export function OrdinaryScreen(): React.JSX.Element | null {
  return OrdinaryView === null ? null : <OrdinaryView style={styles.unseen} pointerEvents="none" />
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  unseen: { position: 'absolute', width: 0, height: 0 },
})
