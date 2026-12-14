import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import * as errors from '../src/wallet/errors'

// The SDK's allowance methods are reached from spark.ts only, each from the functions named here. The
// payer side calls them on account 2, opened and checked current just before the call; the charging side
// calls them on the main connection, which receives every charge, and never opens account 2. The refusals
// the payer side answers are their own classes and reasons, thrown before any SDK call, so a screen can
// tell them apart.

const SRC = join(__dirname, '..', 'src')
const spark = readFileSync(join(SRC, 'wallet', 'spark.ts'), 'utf8')
const ALLOWANCE_CALL = /\.(createTokenAllowance|revokeTokenAllowance|listTokenAllowances|preparePullPayment|pullPayment)\(/
const EVERY_ALLOWANCE_CALL = new RegExp(ALLOWANCE_CALL.source, 'g')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

// The top level functions of spark.ts, each with its own text, up to the next one.
function functions(): { name: string; body: string }[] {
  const starts = [...spark.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)]
  return starts.map((match, i) => ({
    name: match[1],
    body: spark.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : spark.length),
  }))
}

const body = (name: string): string => {
  const found = functions().find(fn => fn.name === name)
  if (!found) {
    throw new Error(`no function ${name} in spark.ts`)
  }
  return found.body
}

test('only spark.ts calls the SDK’s allowance methods', () => {
  const hits = sourceFiles(SRC).flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(EVERY_ALLOWANCE_CALL)].map(() => relative(SRC, file)),
  )
  expect(hits.length).toBeGreaterThan(0)
  expect([...new Set(hits)]).toEqual(['wallet/spark.ts'])
})

const PAYER_SIDE = ['sparkCreateAllowance', 'sparkListGranted', 'sparkRevokeAllowance']
// pullOnRecord makes the one pull call, for both sparkCharge and sparkResumeCharge.
const CHARGING_SIDE = ['sparkListGrantedToMe', 'sparkPrepareCharge', 'pullOnRecord']

test('every caller is on the payer side or the charging side', () => {
  const callers = functions()
    .filter(fn => ALLOWANCE_CALL.test(fn.body))
    .map(fn => fn.name)
    .sort()
  expect(callers).toEqual([...PAYER_SIDE, ...CHARGING_SIDE].sort())
})

test('each call of the payer side is on account 2, opened and checked current just before it', () => {
  for (const name of PAYER_SIDE) {
    const text = body(name)
    const opened = text.search(/sparkOpenAllowanceAccount\(walletId, '(read|prepare)'\)/)
    expect({ name, opened: opened > -1 }).toEqual({ name, opened: true })
    for (const call of text.matchAll(EVERY_ALLOWANCE_CALL)) {
      const before = text.slice(0, call.index)
      expect({ name, onAccount2: /connection\.sdk$/.test(before) }).toEqual({ name, onAccount2: true })
      expect({ name, after: before.lastIndexOf('allowanceStillCurrent(') > opened }).toEqual({ name, after: true })
    }
  }
})

test('each call of the charging side is on the main connection, and its answer discarded once superseded', () => {
  for (const name of CHARGING_SIDE) {
    const text = body(name)
    expect({ name, opensAccount2: /sparkOpenAllowanceAccount\(/.test(text) }).toEqual({ name, opensAccount2: false })
    const main = text.match(/const (connection|sdk) = (requireConnection\(\)|await receiverFreeOfExit\(\))/)
    expect({ name, main: main !== null }).toEqual({ name, main: true })
    const handle = main![1] === 'connection' ? 'connection.sdk' : 'sdk'
    for (const call of text.matchAll(EVERY_ALLOWANCE_CALL)) {
      const before = text.slice(0, call.index)
      expect({ name, onMain: before.endsWith(handle) }).toEqual({ name, onMain: true })
      const after = text.slice(call.index)
      const superseded = after.search(/throw new SparkConnectSuperseded\(\)/)
      const returned = after.search(/\breturn\b/)
      expect({ name, discarded: superseded > -1 && superseded < returned }).toEqual({ name, discarded: true })
    }
  }
})

describe('the refusals of the payer side', () => {
  test.each([
    ['WalletNotActive'],
    ['WalletNotConnected'],
    ['AllowanceNotReady'],
    ['AllowanceIdentityMismatch'],
    ['AllowanceRefused'],
    ['SpendHeldByExit'],
    ['ReceiveHeldByExit'],
    ['StreetCheckNeeded'],
    ['AllowanceTransferUnknown'],
  ])('%s is its own class', name => {
    const refusal = (errors as unknown as Record<string, unknown>)[name]
    expect(typeof refusal).toBe('function')
    expect((refusal as { name: string }).name).toBe(name)
  })

  test('the gates refuse, in order, the switch off, another wallet and a main not synced yet', () => {
    const gates = body('allowanceGates')
    const off = gates.indexOf("throw new AllowanceNotReady('off')")
    const notActive = gates.indexOf('throw new WalletNotActive(walletId)')
    const notSynced = gates.indexOf("throw new AllowanceNotReady('mainNotSynced')")
    expect(off).toBeGreaterThan(-1)
    expect(notActive).toBeGreaterThan(off)
    expect(notSynced).toBeGreaterThan(notActive)
  })

  test('an account 2 still landing past the wait refuses with its own reason, not the main connection busy', () => {
    const landing = body('waitForAllowanceLanding')
    expect(landing).toContain("new AllowanceNotReady('busy')")
    expect(landing).not.toContain('SparkConnectBusy')
  })

  test('private mode and the identity have their own refusals', () => {
    expect(spark).toContain("throw new AllowanceNotReady('settings')")
    expect(spark).toContain('throw new AllowanceIdentityMismatch()')
  })

  test('create refuses a total, a spender and an exit before account 2 opens', () => {
    const create = body('sparkCreateAllowance')
    const order = [
      create.indexOf('allowanceSpend(draft)'),
      create.indexOf('throw new AllowanceRefused(early)'),
      create.indexOf('throw new SpendHeldByExit(hold)'),
      create.indexOf("sparkOpenAllowanceAccount(walletId, 'read')"),
      create.indexOf('throw new AllowanceRefused(refused)'),
      create.indexOf("sparkOpenAllowanceAccount(walletId, 'prepare')"),
      create.indexOf('passStreet('),
      create.search(ALLOWANCE_CALL),
    ]
    expect(body('allowanceSpend')).toContain('throw new AllowanceRefused(street.error)')
    expect(order.every(at => at > -1)).toBe(true)
    expect(order).toEqual(order.slice().sort((a, b) => a - b))
  })

  test('revoke takes no exit hold and no street check', () => {
    const revoke = body('sparkRevokeAllowance')
    expect(revoke).not.toMatch(/exitHoldOnSigner|signerFreeOfExit|passStreet|SpendHeldByExit/)
  })

  test('Add and Move take no destination, only the wallet and an amount', () => {
    expect(spark).toContain('export async function sparkAddToAllowance(walletId: string, baseUnits: bigint)')
    expect(spark).toContain('export async function sparkMoveFromAllowance(walletId: string, baseUnits: bigint)')
    expect(body('provenSparkAddress')).toContain('throw new AllowanceIdentityMismatch()')
  })

  test('Add refuses another wallet, an amount and an exit before account 2 opens, and pays account 2 proven', () => {
    const add = body('sparkAddToAllowance')
    const order = [
      add.indexOf('requireConnected(walletId)'),
      add.indexOf('refuseTransferUnits(baseUnits)'),
      add.indexOf('throw new SpendHeldByExit(hold)'),
      add.indexOf("sparkOpenAllowanceAccount(walletId, 'prepare')"),
      add.indexOf('provenSparkAddress(connection.sdk, connection.ids.id2)'),
      add.indexOf('signerFreeOfExit()'),
      add.indexOf('prepareTransfer(sdk, destination, connection.ids.id2, baseUnits)'),
      add.indexOf('.sendPayment('),
    ]
    expect(order.every(at => at > -1)).toBe(true)
    expect(order).toEqual(order.slice().sort((a, b) => a - b))
    // The Add stays the wallet's, so the protection neither asks nor notes it.
    expect(add).not.toMatch(/passStreet\(|idempotencyKey: [^u]/)
  })

  test('Move refuses another wallet, an amount and an exit before account 2 opens, and pays main proven', () => {
    const move = body('sparkMoveFromAllowance')
    const order = [
      move.indexOf('requireConnected(walletId)'),
      move.indexOf('refuseTransferUnits(baseUnits)'),
      move.indexOf('throw new ReceiveHeldByExit(hold)'),
      move.indexOf("sparkOpenAllowanceAccount(walletId, 'read')"),
      move.indexOf('receiverFreeOfExit()'),
      move.indexOf('provenSparkAddress(main, connection.ids.id1)'),
      move.indexOf('prepareTransfer(connection.sdk, destination, connection.ids.id1, baseUnits)'),
      move.indexOf('connection.sdk.sendPayment('),
    ]
    expect(order.every(at => at > -1)).toBe(true)
    expect(order).toEqual(order.slice().sort((a, b) => a - b))
    expect(move).not.toMatch(/passStreet\(|noteAllowanceLeg\(|notePendingSend\(/)
  })

  test('a send of either leg that did not answer is never retried', () => {
    for (const [name, leg] of [
      ['sparkAddToAllowance', 'add'],
      ['sparkMoveFromAllowance', 'move'],
    ]) {
      const text = body(name)
      expect(text.match(/\.sendPayment\(/g)).toHaveLength(1)
      expect(text).toContain(`throw new AllowanceTransferUnknown('${leg}', cause)`)
    }
  })
})
