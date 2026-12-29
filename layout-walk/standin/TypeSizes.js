// Holds the app's reading of the text size against the text itself. Each row draws a size of the theme on its
// leading through the app's own Text, and beside it the same words at the points the app says that size takes,
// with the system's scaling off. The two are measured, so a reading that parts from what is drawn is said on
// screen, and the photo's check fails.
import React, { useState } from 'react'
import { ScrollView, Text as NativeText, useWindowDimensions, View } from 'react-native'
import { FontScaleProvider, Text, useTextSizes } from '../../src/components/Text'
import { font } from '../../src/theme'

const PAIRS = Object.entries(font.leading).map(([name, leading]) => [name, font.size[name], leading])
const CAPS = [undefined, 1.4]
const WORDS = 'Hxg 21\nHxg 21\nHxg 21'
// Points. React Native rounds a size up to a whole pixel.
const WITHIN = 1.5

function Page() {
  // A scale reaches JS as the nearest 32-bit number, 1.149999976 for 1.15, and is said as it was asked for.
  const fontScale = Number(useWindowDimensions().fontScale.toFixed(3))
  const sizes = useTextSizes()
  const [read, setRead] = useState({})
  const measure = key => ({ nativeEvent: { layout } }) =>
    setRead(now => ({ ...now, [`${fontScale} ${key}`]: [layout.width, layout.height] }))
  const rows = PAIRS.flatMap(([name, size, leading]) => CAPS.map(cap => ({ key: `${name} ${cap ?? 'free'}`, size, leading, cap })))
  const off = []
  let waiting = 0
  for (const { key } of rows) {
    const own = read[`${fontScale} ${key} own`]
    const said = read[`${fontScale} ${key} said`]
    if (!own || !said) {
      waiting += 1
    } else if (Math.abs(own[0] - said[0]) > WITHIN || Math.abs(own[1] - said[1]) > WITHIN) {
      off.push(`${key} is ${own.map(n => n.toFixed(1)).join(' by ')}, said ${said.map(n => n.toFixed(1)).join(' by ')}`)
    }
  }
  const verdict = waiting ? `TYPE WAITS for ${waiting}` : off.length ? `TYPE OFF at ${fontScale}. ${off.join('. ')}` : `TYPE OK at ${fontScale}, ${sizes.even ? 'even' : 'by table'}`
  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#101010' }} contentContainerStyle={{ padding: 24, paddingTop: 48 }}>
      <NativeText allowFontScaling={false} style={{ color: '#ffffff', fontSize: 14 }}>{verdict}</NativeText>
      {rows.map(({ key, size, leading, cap }) => {
        const points = sizes.drawn(size, cap)
        return (
          <View key={`${fontScale} ${key}`} style={{ flexDirection: 'row', gap: 16, marginTop: 8, alignItems: 'flex-start' }}>
            <Text maxFontSizeMultiplier={cap} style={{ color: '#ff7a00', fontSize: size, lineHeight: leading }} onLayout={measure(`${key} own`)}>
              {WORDS}
            </Text>
            <NativeText allowFontScaling={false} style={{ color: '#ffffff', fontSize: points, lineHeight: (points * leading) / size }} onLayout={measure(`${key} said`)}>
              {WORDS}
            </NativeText>
          </View>
        )
      })}
    </ScrollView>
  )
}

export const TypeSizes = () => (
  <FontScaleProvider>
    <Page />
  </FontScaleProvider>
)
