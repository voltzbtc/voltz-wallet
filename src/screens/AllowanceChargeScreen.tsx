import React from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Txt } from '../components/Txt'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { shortAddress } from '../wallet/allowance'
import { viewFromParam } from '../wallet/allowanceFormat'

/**
 * T9, charging one allowance granted to this wallet. It names the payer only, and charges nothing yet;
 * the amount, the confirm and the charge itself come with the charging flow.
 */
export function AllowanceChargeScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const { params } = useRoute<RouteProp<RootStackParamList, 'AllowanceCharge'>>()
  const view = viewFromParam(params.view)
  return (
    <Screen scroll layout="padded">
      <ScreenTitle title={t('allowance.charge.button')} />
      <Txt role="body">{shortAddress(view.ownerAddress)}</Txt>
    </Screen>
  )
}
