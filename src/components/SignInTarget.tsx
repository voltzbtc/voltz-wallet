import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { LnurlAuthAction } from '../wallet/lnurlAuth'
import { hasPunycodeLabel } from '../wallet/lnurlAuth'
import type { PhotoCrop } from '../wallet/photoCrop'
import { font, space } from '../theme'
import { Card } from './Card'
import { Notice } from './Notice'
import { Row } from './Row'
import { SectionLabel } from './SectionLabel'
import { Skeleton } from './Skeleton'
import { Txt } from './Txt'
import { WalletAvatar } from './WalletAvatar'

export type SignInWalletDisplay = {
  name: string
  color: string
  imagePath: string | null
  imageCrop: PhotoCrop | null
  monogram: string
}

const VERB: Record<LnurlAuthAction, string> = {
  login: 'login.verbLogin',
  register: 'login.verbRegister',
  link: 'login.verbLink',
  auth: 'login.verbAuth',
}

type Props = {
  action: LnurlAuthAction
  /** The SDK's domain, drawn whole: it is what the person compares with the browser's address bar. */
  domain: string
  /** Off once the site answered, when there is nothing left to compare. */
  hint?: boolean
  /** The wallet that signs, given only when there is more than one, since each is another account. */
  wallet?: SignInWalletDisplay | null
}

// What a site's sign-in names (Figma: Components, "Sign in", SignInTarget): the verb of its action,
// the domain and the check to make, then the wallet that signs and the warning for an encoded name.
// The domain wraps and is never cut, since a cut name is the one an imitation would hide behind.
export function SignInTarget({ action, domain, hint = true, wallet = null }: Props): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <View style={styles.stack}>
      <View style={styles.head}>
        <SectionLabel style={styles.center}>{t(VERB[action])}</SectionLabel>
        <Txt role="title" testID="sign-in-domain" style={styles.center}>
          {domain}
        </Txt>
        {hint && (
          <Txt role="caption" tone="muted" style={styles.center}>
            {t('login.check')}
          </Txt>
        )}
      </View>
      {wallet && <SignInWallet wallet={wallet} />}
      {hasPunycodeLabel(domain) && (
        <Notice>
          <Txt role="caption">{t('login.punycode')}</Txt>
        </Notice>
      )}
    </View>
  )
}

// The head's shape while the read is out, so nothing moves when it answers (Figma: Sign in · loading).
export function SignInTargetSkeleton(): React.JSX.Element {
  return (
    <View style={styles.head} testID="sign-in-reading">
      <Skeleton width="25%" height={font.leading.sm} style={styles.bar} />
      <Skeleton width="50%" height={font.leading.xxl} style={styles.bar} />
      <Skeleton width="70%" height={font.leading.sm} style={styles.bar} />
    </View>
  )
}

const AVATAR = 44

// The wallet whose key signs (Figma: SignInWallet). Not a control: switching wallets happens where it
// always does, and this only says which one the site will meet.
export function SignInWallet({ wallet }: { wallet: SignInWalletDisplay }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Card padding="default" style={styles.walletCard}>
      <View accessible accessibilityLabel={t('common.twoLabels', { first: t('login.with'), second: wallet.name })}>
        <Row spread gap="md">
          <Txt role="body" tone="muted">
            {t('login.with')}
          </Txt>
          <Row style={styles.name}>
          <WalletAvatar
            color={wallet.color}
            imagePath={wallet.imagePath}
            crop={wallet.imageCrop}
            monogram={wallet.monogram}
            size={AVATAR}
          />
            <Txt role="bodyStrong" style={styles.name}>
              {wallet.name}
            </Txt>
          </Row>
        </Row>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  stack: {
    gap: space.xl,
  },
  // Each text spans the width and centres itself, so a long domain wraps across the whole line.
  head: {
    gap: space.sm,
  },
  bar: {
    alignSelf: 'center',
  },
  center: {
    textAlign: 'center',
  },
  walletCard: {
    paddingVertical: space.md,
  },
  name: {
    flexShrink: 1,
  },
})
