import React, { useLayoutEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { GradientButton } from './GradientButton'
import { MenuRow } from './MenuRow'
import { Sheet, SheetBody } from './Sheet'
import { Skeleton } from './Skeleton'
import { Toggle } from './Toggle'
import { Txt } from './Txt'
import { space } from '../theme'

export type ConfirmRequest = {
  title: string
  // The title holds an address, a domain or a wallet's code, which fits only by breaking. Kept whole it
  // would bring the size of the whole question down, as `identifier` says on ScreenTitle.
  identifier?: boolean
  body?: string
  confirm: string
  cancel: string
  // For what cannot come back, which then wears the danger variant.
  danger?: boolean
  // A choice that goes with the confirm, as a switch above it with a muted line on what it does. Off
  // each time the question opens; the confirm hands its state to `onConfirm`.
  option?: { label: string; note?: string }
  // The body is still being read, so a skeleton of its lines stands in for it and the confirm waits.
  pending?: boolean
  // The confirm leads to another question in this same sheet, so it leaves the sheet open and
  // `onConfirm` swaps the request. A second Modal cannot be presented while the first is leaving.
  leadsOn?: boolean
  onConfirm: (optionOn: boolean) => void | Promise<void>
  // A way to look before deciding, drawn under the confirm. It closes the sheet, then runs.
  extra?: { label: string; onPress: () => void }
}

// Past a double tap, so the tap after the one that changed the question never answers the new one.
// Timed on the steady clock of this process, which a change of the phone's time cannot move. A wall
// clock set back inside the window would hold the confirm until the question changed again, and one
// set forward would let the second tap through.
export const SWAP_GUARD_MS = 500
export const steadyNow = (): number => performance.now()

// The question, for a sheet that asks inside its own panel. A second Modal cannot open from a sheet,
// since over it one window sits on another, and just after it iOS is still dismissing the first and
// the present is refused with nothing to retry it (RCTModalHostViewComponentView). So that sheet swaps
// its content for this and sends its own close to `onClose`.
//
// Swapped in where the panel's own buttons were, the question is guarded from its mount as from any
// change, since nothing moves under the second tap of a double tap. `slidesIn` is for ConfirmSheet
// alone, whose first question arrives with the sheet's presentation, and UIKit takes no touch on a
// view while it animates (UIView.AnimationOptions.allowUserInteraction).
export function ConfirmBody({
  request,
  onClose,
  slidesIn = false,
}: {
  request: ConfirmRequest
  onClose: () => void
  slidesIn?: boolean
}): React.JSX.Element {
  // Held with the question it was set on, so a new question starts off without an effect resetting it
  // a frame late.
  const [choice, setChoice] = useState<{ request: ConfirmRequest; on: boolean } | null>(null)
  const optionOn = choice?.request === request && choice.on
  // Seen as nothing before the mount unless the question slides in, so the first run below arms the
  // guard as a change would.
  const seen = useRef<{ request: ConfirmRequest | null; pending: boolean }>({
    request: slidesIn ? request : null,
    pending: request.pending === true,
  })
  const changedAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    const before = seen.current
    const pending = request.pending === true
    seen.current = { request, pending }
    if (before.request !== request || (before.pending && !pending)) {
      changedAt.current = steadyNow()
    }
  }, [request, request.pending])
  return (
    // Brings the scrolling body itself, since it takes the place of another sheet's content. The sheet
    // around it is an `ownScroll` one.
    <SheetBody>
      <Txt role="subheading" wholeWords={!request.identifier} unspacedWraps>
        {request.title}
      </Txt>
      {request.pending ? (
        // Three lines of text, so a short answer lands without the sheet jumping.
        <View style={styles.pending}>
          <Skeleton />
          <Skeleton />
          <Skeleton width="65%" />
        </View>
      ) : request.body ? (
        <Txt role="body" tone="muted">
          {request.body}
        </Txt>
      ) : null}
      {request.option ? (
        <View>
          <MenuRow
            divider={false}
            label={request.option.label}
            right={
              <Toggle
                value={optionOn}
                onValueChange={on => setChoice({ request, on })}
                accessibilityLabel={request.option.label}
              />
            }
          />
          {request.option.note ? (
            <Txt role="caption" tone="muted">
              {request.option.note}
            </Txt>
          ) : null}
        </View>
      ) : null}
      <GradientButton
        label={request.confirm}
        variant={request.danger ? 'danger' : 'primary'}
        disabled={request.pending}
        onPress={() => {
          if (changedAt.current !== null && steadyNow() - changedAt.current < SWAP_GUARD_MS) {
            return
          }
          if (!request.leadsOn) {
            onClose()
          }
          request.onConfirm(optionOn)
        }}
      />
      {request.extra ? (
        <GradientButton
          label={request.extra.label}
          variant="secondary"
          onPress={() => {
            onClose()
            request.extra?.onPress()
          }}
        />
      ) : null}
      <GradientButton label={request.cancel} variant="secondary" onPress={onClose} />
    </SheetBody>
  )
}

// A question before an action, in the app's own surface. The system's dialog is the one light thing
// in a black app and follows the phone's theme rather than the app's, and it cannot draw a confirm
// that says how much it costs. It closes before it acts, so what the action opens is never under it.
export function ConfirmSheet({
  request,
  onClose,
}: {
  request: ConfirmRequest | null
  onClose: () => void
}): React.JSX.Element {
  // What was asked stays drawn while the sheet leaves.
  const shown = useRef(request)
  shown.current = request ?? shown.current
  const asked = shown.current

  return (
    <Sheet visible={request !== null} onClose={onClose} closeLabel={asked?.cancel ?? ''} ownScroll>
      {asked && <ConfirmBody request={asked} onClose={onClose} slidesIn />}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  pending: { gap: space.sm, paddingVertical: space.xs },
})
