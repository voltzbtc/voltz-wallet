// Authorized charges, which the app ships switched off, open only for a screen that asks. The wallet behind
// them is the stand-in, so nothing is granted or charged.
import { allowancesLive as realLive } from '../../src/wallet/allowance'
import { walk } from './walk'

export * from '../../src/wallet/allowance'

export const allowancesLive = () => walk.screen?.allowances === true || realLive()
