import React from 'react'
import { View } from 'react-native'
import { Card } from './Card'
import { Row } from './Row'
import { TabIcon, type TabIconName } from './TabIcon'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { makeStyles, useColors } from '../hooks/useTheme'

type Props = {
  name: string
  // How it is paid and where, as "Pix · Brazil".
  method: string
  // That the purchase and its support are the provider's, read before the tap that leaves the app.
  line: string
  icon: TabIconName
  onPress: () => void
  // The card being opened draws raised; the others are disabled until it opens or fails.
  busy?: boolean
  disabled?: boolean
}

// A provider on Buy (Android only). The whole card is one target, and it opens the provider's page,
// which a screen reader announces as a link. Figma: Components > OnRampCard.
export function OnRampCard({ name, method, line, icon, onPress, busy = false, disabled = false }: Props): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  return (
    <Touch onPress={onPress} feedback="surface" role="link" state={{ busy, disabled }} disabled={disabled}>
      <Card gap="sm" style={busy && styles.busy}>
        <Row gap="md">
          <TabIcon name={icon} color={colors.text} size={22} />
          <View style={styles.words}>
            <Txt role="bodyBold" wholeWords>
              {name}
            </Txt>
            <Txt role="caption" tone="muted" wholeWords>
              {method}
            </Txt>
          </View>
          <TabIcon name="chevron" color={colors.textSecondary} size={18} />
        </Row>
        <Txt role="caption" tone="muted" wholeWords>
          {line}
        </Txt>
      </Card>
    </Touch>
  )
}

const useStyles = makeStyles(colors => ({
  // Takes what the icons leave, so a long name wraps between them rather than pushing the chevron off.
  words: { flex: 1 },
  busy: { backgroundColor: colors.surfaceRaised },
}))
