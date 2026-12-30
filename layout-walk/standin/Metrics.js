// The page the driver reads first in every configuration: the window as React Native reports it and the
// insets as react-native-safe-area-context reports them, as text, with the insets drawn around it.
import React from 'react'
import { Dimensions, PixelRatio, Platform, Text, View, useWindowDimensions } from 'react-native'
import { SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'

function Page() {
  const window = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const frame = useSafeAreaFrame()
  const screen = Dimensions.get('screen')
  const read = {
    window: { width: window.width, height: window.height },
    screen: { width: screen.width, height: screen.height },
    frame,
    insets,
    scale: window.scale,
    fontScale: window.fontScale,
    pixelRatio: PixelRatio.get(),
    os: Platform.OS,
    osVersion: String(Platform.Version),
    isPad: Platform.isPad === true,
    idiom: Platform.constants?.interfaceIdiom ?? null,
  }
  return (
    <View
      style={{
        flex: 1, backgroundColor: '#ff7a00',
        paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right,
      }}>
      <View style={{ flex: 1, backgroundColor: '#101010', justifyContent: 'center', padding: 16 }}>
        <Text allowFontScaling={false} style={{ color: '#ffffff', fontSize: 14 }}>{`WALK-METRICS ${JSON.stringify(read)}`}</Text>
      </View>
    </View>
  )
}

export const Metrics = () => (
  <SafeAreaProvider>
    <Page />
  </SafeAreaProvider>
)
