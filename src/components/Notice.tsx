import React from 'react'
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import { dangerSoftSurface, font, primarySoftSurface, space, textScale } from '../theme'
import { Card } from './Card'
import { TabIcon } from './TabIcon'
import { useProvidedSizes } from './Text'
import { Txt, roles, type Role } from './Txt'
import { useColors } from '../hooks/useTheme'

const ICON = 20

type Props = {
  children: React.ReactNode
  // `warning` keeps the Bitcoin orange in dollar mode, as primarySoftSurface says. `danger` is for an
  // alarm no later warning can escalate to, and for nothing softer.
  tone?: 'warning' | 'danger'
  style?: StyleProp<ViewStyle>
}

// The style of the text the icon stands beside, read off what the notice is given so that no caller has to say it
// twice. A text with no role is a body, as Txt has it.
function firstText(children: React.ReactNode): TextStyle {
  const [first] = React.Children.toArray(children)
  if (React.isValidElement<{ children?: React.ReactNode; role?: Role }>(first)) {
    if (first.type === React.Fragment) {
      return firstText(first.props.children)
    }
    if (first.type === Txt) {
      return roles[first.props.role ?? 'body']
    }
  }
  return roles.body
}

// How large the icon is and how far under the top of the row. At the default text size and under it the icon opens
// the row, which is the middle of a caption's line and two points over the middle of a body's. A larger text takes
// it along, and there it stands in the middle of the first line, which is never shorter than the icon.
function useIconPlace(children: React.ReactNode): { size: number; top: number } {
  const sizes = useProvidedSizes()
  const { fontSize = font.size.base, lineHeight = fontSize * font.naturalLine } = firstText(children)
  const growth = sizes.growth(fontSize)
  if (growth <= 1) {
    return { size: ICON, top: 0 }
  }
  const size = ICON * Math.min(growth, textScale.noticeIconMax)
  return { size, top: Math.max(0, sizes.line(fontSize, lineHeight) - size) / 2 }
}

// A warning or an alarm: a filled card with its icon ahead of the text. The icon is what stops colour
// being the only sign of the state, for a person who cannot tell the fill from a plain card.
export function Notice({ children, tone = 'warning', style }: Props): React.JSX.Element {
  const colors = useColors()
  const danger = tone === 'danger'
  const { size, top } = useIconPlace(children)
  const icon = (
    <TabIcon name="alert" color={danger ? colors.danger : colors.primaryInk} size={size} strokeWidth={2.5} />
  )
  return (
    <Card style={[danger ? dangerSoftSurface(colors) : primarySoftSurface(colors), style]}>
      <View style={styles.row}>
        {top > 0 ? <View style={{ paddingTop: top }}>{icon}</View> : icon}
        <View style={styles.body}>{children}</View>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  // Takes what the icon leaves, so a long warning wraps beside the icon rather than past the card.
  body: { flex: 1, gap: space.sm },
})
