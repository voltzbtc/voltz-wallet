import { StyleSheet, type TextStyle } from 'react-native'
import type { HistoryStatus } from '../wallet/payment'
import type { AllowanceActivityRow } from '../wallet/allowance'
import type { Tone } from './Txt'

type MovementStatus = HistoryStatus | AllowanceActivityRow['status']

type Look = { tone: Tone; style: TextStyle | undefined }

const styles = StyleSheet.create({
  struck: { textDecorationLine: 'line-through' },
})

/**
 * How a movement's amount is drawn wherever a list of payments shows one: History, an asset's
 * movements and the balance for charges. Money that never moved cannot pass for money that did, so a
 * failed amount takes the danger tone and a strike, a pending one is muted, and only money that
 * arrived takes the success tone. The strike is the one decoration no tone carries, so it comes as a
 * style spread beside the tone.
 */
export function movementLook(status: MovementStatus, arrived: boolean): Look {
  if (status === 'failed') {
    return { tone: 'danger', style: styles.struck }
  }
  if (status === 'pending') {
    return { tone: 'muted', style: undefined }
  }
  return { tone: arrived ? 'success' : 'default', style: undefined }
}
