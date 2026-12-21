import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { ContactAvatar } from './ContactAvatar'
import { TabIcon } from './TabIcon'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { useAccent } from '../wallet/dollarMode'
import type { ContactPhoto } from '../wallet/contactRecords'
import { space } from '../theme'
import { makeStyles } from '../hooks/useTheme'

type Props = {
  name: string
  address: string
  photo?: ContactPhoto | null
  favourite: boolean
  onPress: () => void
  onLongPress: () => void
  style?: React.ComponentProps<typeof Touch>['style']
}

// A row of the contact list, 72 high. It has no trailing control, since the letter bar runs down that
// edge; editing is reached by holding the row.
export function ContactBookRow({ name, address, photo, favourite, onPress, onLongPress, style }: Props): React.JSX.Element {
  const styles = useStyles()
  const { t } = useTranslation()
  const { accent } = useAccent()
  return (
    <Touch onPress={onPress} onLongPress={onLongPress} feedback="row" hint={t('contacts.holdHint')} style={[styles.row, style]}>
      <ContactAvatar name={name} photo={photo} />
      <View style={styles.text}>
        <View style={styles.nameLine}>
          <Txt role="bodyStrong" style={styles.name}>
            {name}
          </Txt>
          {favourite && (
            <View accessible accessibilityLabel={t('contacts.isFavourite')}>
              <TabIcon name="star-filled" color={accent} size={14} />
            </View>
          )}
        </View>
        <Txt role="caption" tone="muted" lines={1}>
          {address}
        </Txt>
      </View>
    </Touch>
  )
}

const useStyles = makeStyles(() => ({
  // Laid across by the style, since a Touch is a column.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
  },
  text: { flex: 1, gap: space.xs },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  name: { flexShrink: 1 },
}))
