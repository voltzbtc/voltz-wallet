import React, { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Share, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import QRCode from 'react-native-qrcode-svg'
import Clipboard from '@react-native-clipboard/clipboard'
import { Sheet } from './Sheet'
import { Card } from './Card'
import { Txt } from './Txt'
import { Notice } from './Notice'
import { ErrorBox } from './ErrorBox'
import { Skeleton } from './Skeleton'
import { GradientButton } from './GradientButton'
import { ChunkedAddress } from './ChunkedAddress'
import { TabIcon } from './TabIcon'
import { RECEIVE_QR_SIZE, useReceiveStyles } from './receiveStyles'
import { qrFrame, radius, space } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import { ALLOWANCE_SYNC_WAIT_MS, sparkChargeAddress, sparkConnectedWalletId } from '../wallet/spark'
import { exitHoldOnSend } from '../wallet/exitHold'
import { ReceiveHeldByExit } from '../wallet/errors'
import { answerWithin } from '../wallet/answerWithin'

type Shown =
  | { kind: 'loading' }
  | { kind: 'address'; address: string }
  | { kind: 'failed' }
  | { kind: 'held'; hold: 'exit' | 'unread' }

const COPIED_MS = 2000

type Props = {
  // The wallet whose main address is shown, the one the received tab reads; null keeps the sheet closed.
  walletId: string | null
  visible: boolean
  onClose: () => void
}

/**
 * T10, the main account's Spark address that payers grant allowances to, with Copy and Share. The address
 * is read each time the sheet opens, through sparkChargeAddress for the wallet asked, so a decoy session
 * shows its own wallet's and an answer for a wallet no longer connected never shows. An emergency exit
 * hides it, as Receive does, since a shown address is a new way to receive into the wallet; the hold is
 * read again on each tap, before anything leaves the sheet.
 */
export function AllowanceAddressSheet({ walletId, visible, onClose }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const receiveStyles = useReceiveStyles()
  const colors = useColors()
  const [shown, setShown] = useState<Shown>({ kind: 'loading' })
  const [copied, setCopied] = useState(false)
  // Each read and each tap carries the number of the opening it belongs to, so an answer that comes once
  // the sheet closed or read again changes nothing.
  const seq = useRef(0)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = (wallet: string) => {
    const at = ++seq.current
    setShown({ kind: 'loading' })
    setCopied(false)
    readAddress(wallet).then(next => {
      if (at === seq.current) {
        setShown(next)
      }
    })
  }

  useEffect(() => {
    if (visible && walletId !== null) {
      load(walletId)
    }
    if (!visible) {
      seq.current++
    }
  }, [visible, walletId])

  useEffect(
    () => () => {
      seq.current++
      if (copyTimer.current) {
        clearTimeout(copyTimer.current)
      }
    },
    [],
  )

  // The hold is read again at the tap, and the address leaves only while it is the connected wallet's.
  const unlessHeld = (act: (address: string) => void) => {
    if (shown.kind !== 'address' || walletId === null) {
      return
    }
    const { address } = shown
    const at = seq.current
    exitHoldOnSend(sparkConnectedWalletId()).then(
      hold => {
        if (at !== seq.current) {
          return
        }
        if (hold !== 'none') {
          seq.current++
          setShown({ kind: 'held', hold })
          return
        }
        if (sparkConnectedWalletId() !== walletId) {
          seq.current++
          setShown({ kind: 'failed' })
          return
        }
        act(address)
      },
      () => {
        if (at === seq.current) {
          seq.current++
          setShown({ kind: 'held', hold: 'unread' })
        }
      },
    )
  }

  const copy = () =>
    unlessHeld(address => {
      Clipboard.setString(address)
      setCopied(true)
      // The label change is visual only; a screen reader hears nothing unless told.
      AccessibilityInfo.announceForAccessibility(t('allowance.address.copied'))
      if (copyTimer.current) {
        clearTimeout(copyTimer.current)
      }
      copyTimer.current = setTimeout(() => setCopied(false), COPIED_MS)
    })

  // A share sheet dismissed or refused by the system has nothing to say to the person.
  const share = () => unlessHeld(address => Share.share({ message: address }).catch(() => undefined))

  const ready = shown.kind === 'address'

  return (
    <Sheet visible={visible} onClose={onClose} closeLabel={t('common.close')}>
      <Txt role="subheading" wholeWords unspacedWraps>{t('allowance.address.title')}</Txt>
      {shown.kind === 'held' ? (
        <Notice>
          {shown.hold === 'exit' && <Txt role="body">{t('allowance.err.exitHeld')}</Txt>}
          <Txt role="body">
            {t(shown.hold === 'exit' ? 'allowance.address.exitHeld' : 'emergencyExit.receiveHeldUnread')}
          </Txt>
        </Notice>
      ) : (
        <Txt role="body" tone="muted">
          {t('allowance.address.body')}
        </Txt>
      )}
      {shown.kind === 'failed' && (
        <View style={styles.failed}>
          <ErrorBox message={t('allowance.address.failed')} />
          <GradientButton
            label={t('allowance.err.retry')}
            variant="secondary"
            onPress={() => walletId !== null && load(walletId)}
          />
        </View>
      )}
      {shown.kind === 'loading' && (
        <Skeleton width="100%" height={RECEIVE_QR_SIZE + space.lg * 2 + space.xxl} borderRadius={radius.lg} />
      )}
      {shown.kind === 'address' && (
        <Card centered style={receiveStyles.card}>
          <View style={styles.qrWrap}>
            <QRCode value={shown.address} size={RECEIVE_QR_SIZE} />
          </View>
          <View style={receiveStyles.addressBlock}>
            <ChunkedAddress value={shown.address} chunked />
          </View>
        </Card>
      )}
      {(shown.kind === 'loading' || shown.kind === 'address') && (
        <>
          <GradientButton
            label={t(copied ? 'allowance.address.copied' : 'allowance.address.copy')}
            variant="secondary"
            disabled={!ready}
            icon={<TabIcon name="copy" color={colors.text} size={18} />}
            onPress={copy}
          />
          <GradientButton
            label={t('allowance.address.share')}
            variant="secondary"
            disabled={!ready}
            icon={<TabIcon name="share" color={colors.text} size={18} />}
            onPress={share}
          />
        </>
      )}
    </Sheet>
  )
}

// The exit hold first, then the address within the same wait as the other charges reads. No answer by
// then, or any refusal but the exit's, is a failure the person can retry.
async function readAddress(walletId: string): Promise<Shown> {
  let hold: 'none' | 'exit' | 'unread'
  try {
    hold = await exitHoldOnSend(sparkConnectedWalletId())
  } catch {
    hold = 'unread'
  }
  if (hold !== 'none') {
    return { kind: 'held', hold }
  }
  try {
    const address = await answerWithin(sparkChargeAddress(walletId), ALLOWANCE_SYNC_WAIT_MS)
    return address === null ? { kind: 'failed' } : { kind: 'address', address }
  } catch (cause) {
    if (cause instanceof ReceiveHeldByExit) {
      return { kind: 'held', hold: cause.hold }
    }
    return { kind: 'failed' }
  }
}

const useStyles = makeStyles(() => ({
  qrWrap: qrFrame,
  failed: { gap: space.md },
}))
