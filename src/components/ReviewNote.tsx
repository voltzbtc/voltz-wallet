import React from 'react'
import { StyleSheet } from 'react-native'
import { space } from '../theme'
import { Txt } from './Txt'

type Props = {
  children: string
}

// The muted line a review draws above its confirm, such as a quote that moved or the step a send is
// on. It owns the space below it and takes no style, so every note sits the same distance from the
// next note or the button, as the ReviewNote component in the design file does. A failure is an
// `ErrorBox`, never this line.
export function ReviewNote({ children }: Props): React.JSX.Element {
  return (
    <Txt role="caption" tone="muted" style={styles.note}>
      {children}
    </Txt>
  )
}

const styles = StyleSheet.create({
  note: {
    marginBottom: space.md,
  },
})
