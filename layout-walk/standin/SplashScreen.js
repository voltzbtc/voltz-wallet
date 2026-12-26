// The splash is two seconds of motion, so a photo of it would land on any frame. The walk skips it.
import { useEffect } from 'react'

export function SplashScreen({ onDone }) {
  useEffect(() => {
    onDone()
    // Once per launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}
