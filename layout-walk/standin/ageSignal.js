// The store's age signal, answered by the screen: `minor` makes the store say the person is under 18, and
// any other leaves the app's own reading alone.
import { ageVerdictNow as realNow, askAgeSignal as realAsk } from '../../src/wallet/ageSignal'
import { walk } from './walk'

export * from '../../src/wallet/ageSignal'

export const ageVerdictNow = () => (walk.screen?.minor ? 'minor' : realNow())
export const askAgeSignal = async () => (walk.screen?.minor ? 'minor' : realAsk())
