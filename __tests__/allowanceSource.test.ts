import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import * as errors from '../src/wallet/errors'

// The SDK's allowance methods are reached from spark.ts only, each from the functions named here, on
// account 2 opened and checked current just before the call. The refusals the payer side answers are
// their own classes and reasons, thrown before any SDK call, so a screen can tell them apart.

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

test('each call is on account 2, opened and checked current just before it', () => {
  const callers = functions().filter(fn => ALLOWANCE_CALL.test(fn.body))
  expect(callers.map(fn => fn.name).sort()).toEqual(['sparkCreateAllowance', 'sparkListGranted', 'sparkRevokeAllowance'])
  for (const { name, body: text } of callers) {
    const opened = text.search(/sparkOpenAllowanceAccount\(walletId, '(read|prepare)'\)/)
    expect({ name, opened: opened > -1 }).toEqual({ name, opened: true })
    for (const call of text.matchAll(EVERY_ALLOWANCE_CALL)) {
      const before = text.slice(0, call.index)
      expect({ name, onAccount2: /connection\.sdk$/.test(before) }).toEqual({ name, onAccount2: true })
      expect({ name, after: before.lastIndexOf('allowanceStillCurrent(') > opened }).toEqual({ name, after: true })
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
    ['StreetCheckNeeded'],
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
})
