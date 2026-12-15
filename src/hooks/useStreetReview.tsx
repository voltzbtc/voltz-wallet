import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Txt } from '../components/Txt'
import { space } from '../theme'
import type { StreetOptions, StreetPrecheck } from '../wallet/spark'
import { approveSend, type Prompt } from '../wallet/streetGuard'
import { STREET_CAPTION, type StreetWord } from './useStreetBiometry'

// Street protection on a spend's review, shared by every screen that confirms one.

// Whether the precheck of the review named `id` asked, which only says whether the caption shows: in
// flight or failed it shows nothing, and the press runs its own check either way. `id` is null with no
// review in front, and `check` is asked again each time `id` changes.
export function useStreetAsk(id: string | null, check: () => Promise<StreetPrecheck>): boolean {
  const [asked, setAsked] = useState<string | null>(null)
  const latest = useRef(check)
  latest.current = check
  useEffect(() => {
    if (id === null) {
      return
    }
    let live = true
    const answer = (asks: boolean) => {
      if (live) {
        setAsked(current => (asks ? id : current === id ? null : current))
      }
    }
    // A promise from the start, so a precheck that throws as it is called counts as one that failed.
    Promise.resolve()
      .then(() => latest.current())
      .then(
        precheck => answer(precheck.ask),
        () => answer(false),
      )
    return () => {
      live = false
    }
  }, [id])
  return id !== null && asked === id
}

// Street protection at the press. The precheck decides whether to ask the biometric; one that fails
// asks nothing here and leaves the decision to the confirm's own gate, which refuses a spend it asks
// for without an approval, so a failed read never lets a spend skip the check. Null when the biometric
// was cancelled or failed, and the spend then never reaches the confirm.
export async function streetOptionsFor(
  check: () => Promise<StreetPrecheck>,
  prompt: Prompt,
): Promise<[] | [StreetOptions] | null> {
  let precheck: StreetPrecheck
  try {
    precheck = await check()
  } catch {
    return []
  }
  if (!precheck.ask) {
    return []
  }
  const approval = await approveSend(precheck.key, prompt)
  return approval === null ? null : [{ approval }]
}

// The line above Confirm saying why the biometric is asked.
export function StreetCaption({ word, style }: { word: StreetWord; style?: StyleProp<TextStyle> }) {
  const { t } = useTranslation()
  return (
    <Txt role="caption" tone="muted" style={[styles.line, style]}>
      {t(STREET_CAPTION[word])}
    </Txt>
  )
}

const styles = StyleSheet.create({
  line: {
    textAlign: 'center',
    marginBottom: space.md,
  },
})
