import React from 'react'
import { StyleSheet, View } from 'react-native'
import { alpha } from '../theme'

// The copy of a shared image that iOS turns into the PNG, laid out at the export size under the
// preview: unseen, untouchable and out of the accessibility tree. iOS draws an Svg's viewBox onto the
// view's own bounds whatever size toDataURL is asked for, and renders this copy from those bounds,
// which take no account of the layer's opacity (docs/address-card.md).
export function ExportCopy({
  testID,
  onLayout,
  children,
}: {
  testID: string
  onLayout?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <View
      style={styles.copy}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={onLayout}
      testID={testID}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  copy: {
    position: 'absolute',
    top: 0,
    left: 0,
    opacity: alpha.concealed,
  },
})
