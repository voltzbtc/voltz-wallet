import { endBatchSend, noteBatchInFlight, type BatchInDoubtRecord } from '../../src/wallet/batchInDoubt'

// A record left on disk by a send that is no longer under way: the process died, or the SDK's answer
// left the outcome unknown. A bare note stands for a send still under way, which only it may clear.
export const leftOnDisk = (record: BatchInDoubtRecord): Promise<void> =>
  noteBatchInFlight(record).then(endBatchSend)
