import React, { useEffect, useRef, useState } from 'react'
import { Animated, Modal, Pressable, StyleSheet, type View } from 'react-native'
import { useTranslation } from 'react-i18next'
import QRCode from 'react-native-qrcode-svg'
import { Touch } from './Touch'
import { useCloseOnLock } from './UnderLock'
import { MODAL_ORIENTATIONS } from './modalOrientations'
import { RECEIVE_QR_SIZE } from './receiveStyles'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { makeStyles } from '../hooks/useTheme'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'
import { motion, qrFrame, qrFrameLarge } from '../theme'
import { qrText } from '../wallet/qrText'

const LARGE_SIZE = 300
const LARGE_FRAME = LARGE_SIZE + 2 * qrFrameLarge.padding

type Props = {
  value: string
  // What the code is, read before the hint that a tap enlarges it. Absent, the hint is all it says.
  label?: string
  // The last thing that happened to the code, by identity, null for nothing. Each new one closes the enlarged
  // code, which covers the place where the screen tells it.
  news?: object | null
  // The side of the small code and the white round it, for a caller that knows the room it has.
  size?: number
  margin?: number
}

// A code on its white frame, which a tap enlarges over the screen. The enlarged one is a window over
// everything the app draws, so it is mounted with the small one and never apart from it: a code that leaves
// the screen for any reason takes its window along at once, and what came in its place is in sight. Both
// platforms close a Modal that unmounts open.
export function EnlargeableCode({
  value,
  label,
  news = null,
  size = RECEIVE_QR_SIZE,
  margin,
}: Props): React.JSX.Element {
  const styles = useStyles()
  const { t } = useTranslation()
  // Read on every render, so the code still flies from its place after a rotation or a split screen resize.
  const page = useWindowLayout()
  // No wider than the usable width and no taller than the window, with the code giving way and the frame round
  // it kept. Lying down, a phone is not as tall as the frame.
  const frame = Math.min(LARGE_FRAME, page.usable, page.height)
  const code = useRef<View>(null)
  const [source, setSource] = useState<{ cx: number; cy: number; size: number } | null>(null)
  const [open, setOpen] = useState(false)
  // The PIN asked again closes it at once too, with no flight back that would play over the lock.
  const underLock = useCloseOnLock(open, () => setOpen(false))
  const latest = useRef({ news, underLock })
  latest.current = { news, underLock }
  const zoom = useRef(new Animated.Value(0)).current
  // Under reduced motion the enlarged code fades in and out where it is drawn, without the flight.
  const reduced = useReduceMotion()

  useEffect(() => {
    if (open) {
      zoom.setValue(0)
      Animated.timing(zoom, { toValue: 1, duration: motion.base, useNativeDriver: true }).start()
    }
  }, [open, zoom])

  useEffect(() => {
    if (news !== null) {
      setOpen(false)
    }
  }, [news])

  // The place is told a moment after the tap. A lock or a piece of news in between has the screen, and closed
  // nothing, since nothing was open yet.
  function enlarge(): void {
    code.current?.measureInWindow((x, y, width) => {
      if (latest.current.underLock || latest.current.news !== news) {
        return
      }
      setSource({ cx: x + width / 2, cy: y + width / 2, size: width })
      setOpen(true)
    })
  }

  function close(): void {
    Animated.timing(zoom, { toValue: 0, duration: motion.fast, useNativeDriver: true }).start(() => setOpen(false))
  }

  // From where the small code stands to the middle of the window.
  const fly = (from: number, to: number) =>
    zoom.interpolate({ inputRange: [0, 1], outputRange: [reduced ? to : from, to] })

  return (
    <>
      <Touch
        ref={code}
        onPress={enlarge}
        feedback="surface"
        label={label ?? t('receive.enlargeQr')}
        hint={label === undefined ? undefined : t('receive.enlargeQr')}
        style={margin === undefined ? styles.small : [styles.small, { padding: margin }]}>
        <QRCode value={qrText(value)} size={size} />
      </Touch>
      <Modal
        visible={open && !underLock}
        transparent
        supportedOrientations={MODAL_ORIENTATIONS}
        animationType="none"
        onRequestClose={close}>
        <Animated.View style={[styles.backdrop, sidePadding(page, 'usable'), { opacity: zoom }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            onPress={close}
          />
          {source !== null && (
            <Animated.View
              style={[
                styles.large,
                {
                  transform: [
                    { translateX: fly(source.cx - page.centre, 0) },
                    { translateY: fly(source.cy - page.height / 2, 0) },
                    { scale: fly(source.size / frame, 1) },
                  ],
                },
              ]}>
              <QRCode value={qrText(value)} size={frame - 2 * qrFrameLarge.padding} />
            </Animated.View>
          )}
        </Animated.View>
      </Modal>
    </>
  )
}

const useStyles = makeStyles(colors => ({
  small: qrFrame,
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrimStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  large: qrFrameLarge,
}))
