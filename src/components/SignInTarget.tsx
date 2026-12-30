import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { holdName } from '../i18n/direction'
import type { LnurlAuthAction } from '../wallet/lnurlAuth'
import { hasPunycodeLabel } from '../wallet/lnurlAuth'
import type { PhotoCrop } from '../wallet/photoCrop'
import { useAccent } from '../wallet/dollarMode'
import { dangerSoftSurface, font, primarySoftSurface, radius, space } from '../theme'
import { Card } from './Card'
import { Notice } from './Notice'
import { Row } from './Row'
import { Skeleton } from './Skeleton'
import { TabIcon } from './TabIcon'
import { Txt } from './Txt'
import { WalletAvatar } from './WalletAvatar'
import { useColors } from '../hooks/useTheme'

export type SignInWalletDisplay = {
  name: string
  color: string
  imagePath: string | null
  imageCrop: PhotoCrop | null
  monogram: string
}

const WANTS: Record<LnurlAuthAction, string> = {
  login: 'login.wantsLogin',
  register: 'login.wantsRegister',
  link: 'login.wantsLink',
  auth: 'login.wantsAuth',
}

// SuccessMark's disc, a 48 mark with 24 around it, so the badge and the mark that replaces it on success
// are one shape.
const BADGE_ICON = 48
const BADGE = BADGE_ICON + space.xl * 2
const ROW_ICON = 20
const AVATAR = 44

// The disc at the top of a sign-in (Figma: Components, "Sign in v2", SignInBadge): a key on the soft
// primary while the site waits, an alert on the soft danger once it could not be confirmed. The soft
// fills follow no mode, so the key keeps the primary on its own fill as the Notice's icon does.
// Decorative, since the domain and the message under it say what it means.
export function SignInBadge({ tone = 'accent' }: { tone?: 'accent' | 'danger' }): React.JSX.Element {
  const colors = useColors()
  const danger = tone === 'danger'
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.badge, danger ? dangerSoftSurface(colors) : primarySoftSurface(colors)]}>
      <TabIcon name={danger ? 'alert' : 'key'} color={danger ? colors.danger : colors.primaryInk} size={BADGE_ICON} />
    </View>
  )
}

type HeadProps = {
  /** Absent when there is no site to name, as for a code that does not read. */
  action?: LnurlAuthAction
  /** The SDK's domain, drawn whole: it is what the person compares with the browser's address bar. */
  domain?: string
  /** Off once the site answered: the request is over, and there is nothing left to compare. */
  asking?: boolean
  tone?: 'accent' | 'danger'
}

// The site as the subject of the request, as Breez's Glow says it ("wants you to log in"): the domain
// whole and wrapping, never cut, since a cut name is the one an imitation hides behind.
export function SignInHead({ action, domain, asking = true, tone = 'accent' }: HeadProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <View style={styles.head}>
      <SignInBadge tone={tone} />
      {domain !== undefined && action !== undefined && (
        <View style={styles.names}>
          <Txt role="title" testID="sign-in-domain" style={styles.center}>
            {domain}
          </Txt>
          {asking && (
            <>
              <Txt role="body" tone="muted" style={styles.center}>
                {t(WANTS[action])}
              </Txt>
              <Txt role="caption" tone="muted" style={styles.center}>
                {t('login.check')}
              </Txt>
            </>
          )}
        </View>
      )}
    </View>
  )
}

type FactsProps = {
  domain: string
  /** The wallet that signs, given only when there is more than one, since each is another account. */
  wallet?: SignInWalletDisplay | null
}

// What a person needs before the tap (Figma: SignInRow): no password is asked, the site learns nothing
// of the funds, and, with several wallets, which one the site will meet. Then the warning for an
// encoded name.
export function SignInFacts({ domain, wallet = null }: FactsProps): React.JSX.Element {
  const { t } = useTranslation()
  const { accent } = useAccent()
  return (
    <View style={styles.column}>
      <Card padding="inset">
        <Row pad="default" gap="md" divider>
          <TabIcon name="key" color={accent} size={ROW_ICON} />
          <Txt role="body" style={styles.fill}>
            {t('login.noPassword')}
          </Txt>
        </Row>
        <Row pad="default" gap="md" divider={wallet !== null}>
          <TabIcon name="shield" color={accent} size={ROW_ICON} />
          <Txt role="body" style={styles.fill}>
            {t('login.private')}
          </Txt>
        </Row>
        {wallet && (
          <View accessible accessibilityLabel={t('common.twoLabels', { first: t('login.with'), second: holdName(wallet.name) })}>
            <Row pad="default" spread gap="md">
              <Txt role="body" tone="muted">
                {t('login.with')}
              </Txt>
              <Row style={styles.fill}>
                <WalletAvatar
                  color={wallet.color}
                  imagePath={wallet.imagePath}
                  crop={wallet.imageCrop}
                  monogram={wallet.monogram}
                  size={AVATAR}
                />
                <Txt role="bodyStrong" style={styles.fill}>
                  {wallet.name}
                </Txt>
              </Row>
            </Row>
          </View>
        )}
      </Card>
      {hasPunycodeLabel(domain) && (
        <Notice>
          <Txt role="caption">{t('login.punycode')}</Txt>
        </Notice>
      )}
    </View>
  )
}

// The head's and the card's shape while the read is out, so nothing moves when it answers.
export function SignInSkeleton(): React.JSX.Element {
  return (
    <View style={styles.column} testID="sign-in-reading">
      <View style={styles.head}>
        <Skeleton width={BADGE} height={BADGE} borderRadius={radius.full} />
        <View style={styles.names}>
          <Skeleton width="50%" height={font.leading.xxl} style={styles.bar} />
          <Skeleton width="40%" height={font.leading.base} style={styles.bar} />
          <Skeleton width="70%" height={font.leading.sm} style={styles.bar} />
        </View>
      </View>
      <Skeleton height={font.leading.base * 2 + space.md * 4} borderRadius={radius.lg} />
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    padding: space.xl,
    borderRadius: radius.full,
  },
  head: {
    alignItems: 'center',
    gap: space.xl,
  },
  // Each text spans the width and centres itself, so a long domain wraps across the whole line.
  names: {
    alignSelf: 'stretch',
    gap: space.sm,
  },
  center: {
    textAlign: 'center',
  },
  bar: {
    alignSelf: 'center',
  },
  // Width comes from the screen's stack, which stretches what it holds.
  column: {
    gap: space.lg,
  },
  fill: {
    flexShrink: 1,
  },
})
