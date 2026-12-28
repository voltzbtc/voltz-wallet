import { useEffect, useState } from 'react'
import { AccessibilityInfo } from 'react-native'

// Whether a screen reader is on, for a drawing that says less than the words it stands for. False until the
// phone answers and when it does not, and it follows the setting while the screen is up. `asks` is false
// where the answer changes nothing, and nothing is asked.
export function useScreenReader(asks: boolean): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!asks) {
      return undefined
    }
    let alive = true
    AccessibilityInfo.isScreenReaderEnabled()
      .then(answer => alive && setOn(answer))
      .catch(() => undefined)
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn)
    return () => {
      alive = false
      sub.remove()
    }
  }, [asks])
  return on
}
