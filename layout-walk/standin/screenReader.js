// A screen reader turned off with the screen open: on for the first seconds of a screen that says `readerOff`,
// and off after. Any other screen keeps the app's own reading.
import { useEffect, useState } from 'react'
import { useScreenReader as useReal } from '../../src/hooks/useScreenReader'
import { walk } from './walk'

const ON_FOR = 9000

export function useScreenReader(asks) {
  const real = useReal(asks)
  const [on, setOn] = useState(walk.screen?.readerOff === true)
  useEffect(() => {
    if (!on) {
      return undefined
    }
    const timer = setTimeout(() => setOn(false), ON_FOR)
    return () => clearTimeout(timer)
  }, [on])
  return asks && walk.screen?.readerOff ? on : real
}
