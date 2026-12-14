import { readFileSync } from 'fs'
import { join } from 'path'

// Every SDK call that takes money out of the wallet sits in a function of spark.ts that passes street
// protection before it, and passing decides and notes the spend in one turn of the guard (admitSend), so
// a new call site fails here until it does the same or joins the exemptions with its reason.

const source = readFileSync(join(__dirname, '..', 'src', 'wallet', 'spark.ts'), 'utf8')
const guard = readFileSync(join(__dirname, '..', 'src', 'wallet', 'streetGuard.ts'), 'utf8')

// The top level functions of spark.ts, each with its own text, up to the next one.
function functions(): { name: string; body: string }[] {
  const starts = [...source.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)]
  return starts.map((match, i) => ({
    name: match[1],
    body: source.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : source.length),
  }))
}

// Creating an allowance takes nothing out at once, but lets its spender take up to the total, so the
// protection counts the total when it is granted.
const SPENDS = /\.(sendPayment|sendBatch|lnurlPay|refundDeposit|recoverFunds|createTokenAllowance)\(/

// Where a spend call may stand without passStreet before it, and why.
const EXEMPT: Record<string, string> = {
  // A conversion to the wallet's own address: the money stays in the wallet.
  sparkConfirmConvertLeg: 'converting',
  // USDB to the wallet's own account 2, which stays the wallet's. Nothing notes it in the ledger: once
  // the send answers, allowanceLegs keeps it out of the history's sum, and an Add the file lacks counts.
  sparkAddToAllowance: 'own account 2',
  // Signed on account 2 and paid to the main account of the same words, so nothing leaves the main
  // account and nothing reaches the history the protection sums.
  sparkMoveFromAllowance: 'from account 2',
}

describe('street protection in spark.ts (I1)', () => {
  const calling = functions().filter(fn => SPENDS.test(fn.body))

  it('finds the spend calls it guards', () => {
    expect(calling.map(fn => fn.name).sort()).toEqual([
      'sparkAddToAllowance',
      'sparkConfirmConvertLeg',
      'sparkConfirmLnurlPay',
      'sparkConfirmSend',
      'sparkConfirmSendHeld',
      'sparkCreateAllowance',
      'sparkMoveFromAllowance',
      'sparkRecoverFunds',
      'sparkRefundDeposit',
      'sparkSendBatch',
    ])
  })

  it.each(calling.filter(fn => !(fn.name in EXEMPT)).map(fn => [fn.name, fn.body]))(
    '%s passes the protection, which notes the spend, before the SDK',
    (_name, body) => {
      const call = body.search(SPENDS)
      const pass = Math.min(
        ...[/passStreet\(/, /takePrepared\(/, /passExit\(/].map(re => {
          const at = body.search(re)
          return at < 0 ? Infinity : at
        }),
      )
      expect(pass).toBeLessThan(call)
    },
  )

  // A decision taken in one turn and a note written in another let a second send be decided before the
  // first is counted (I3), so the gate has no other way to decide or to note.
  it('decides and notes each spend in one step', () => {
    for (const name of ['passStreet', 'passExit']) {
      expect(functions().find(fn => fn.name === name)?.body).toMatch(/admitSend\(/)
    }
    expect(source).not.toMatch(/\b(noteSpend|noteUnknownSpend|takeApproval)\b/)
    const deciding = functions().filter(fn => /\bcheckSend\(/.test(fn.body)).map(fn => fn.name)
    expect(deciding).toEqual(['streetPrecheck'])
  })

  it('takes a prepared send only inside passStreet, once it may go', () => {
    for (const [name, map] of [
      ['takePrepared', 'preparedSends'],
      ['sparkConfirmLnurlPay', 'lnurlPayPrepared'],
      ['sparkSendBatch', 'preparedBatches'],
    ]) {
      const body = functions().find(fn => fn.name === name)?.body ?? ''
      expect(body.search(/passStreet\(/)).toBeGreaterThan(-1)
      expect(body.search(/passStreet\(/)).toBeLessThan(body.search(new RegExp(`${map}\\.delete\\(`)))
    }
  })

  // A retry sends only what sendHeld kept, and sendHeld is reached only from a confirm that passed.
  it('lets the held send retry through only for sends that passed', () => {
    const resends = functions().filter(fn => /\.resend\(/.test(fn.body)).map(fn => fn.name)
    expect(resends).toEqual(['sparkRetryHeldSend'])
    const keeps = functions().filter(fn => /heldSends\.set\(/.test(fn.body)).map(fn => fn.name)
    expect(keeps).toEqual(['sendHeld'])
    const holding = functions().filter(fn => /\bsendHeld\(/.test(fn.body) && fn.name !== 'sendHeld')
    expect(holding.map(fn => fn.name).sort()).toEqual(['sparkConfirmLnurlPay', 'sparkConfirmSendHeld'])
    for (const fn of holding) {
      const pass = Math.max(fn.body.search(/passStreet\(/), fn.body.search(/takePrepared\(/))
      expect(pass).toBeGreaterThan(-1)
      expect(pass).toBeLessThan(fn.body.search(/\bsendHeld\(/))
    }
  })

  // The approval is the biometric alone. Neither the gate nor the guard that makes approvals reaches the
  // PIN module or anything that asks for a code, read on code with comments left out, so a comment that
  // says no PIN is no false alarm and a PIN path under any of the module's names is caught.
  it('takes no PIN anywhere in the gate (I6)', () => {
    const code = (text: string) => text.replace(/\/\/[^\n]*/g, '')
    const pinNames = Object.keys(jest.requireActual('../src/wallet/pin') as object)
    const asksForCode = new RegExp(`\\b(${pinNames.join('|')}|passcode|deviceCredential)\\b|from '\\./pin'`, 'i')
    expect(pinNames).toEqual(expect.arrayContaining(['verifyPin', 'verifyPinForSession', 'enterPin']))
    const gate = functions()
      .filter(fn => /^(passStreet|passExit|streetReads|streetPrecheck|takePrepared)$/.test(fn.name))
      .map(fn => fn.body)
      .join('\n')
    expect(gate).toMatch(/admitSend\(/)
    expect(code(gate)).not.toMatch(asksForCode)
    expect(code(guard)).not.toMatch(asksForCode)
    const approve = guard.slice(guard.search(/export async function approveSend\(/))
    expect(approve.slice(0, approve.search(/\n}\n/))).toMatch(/unlockWithBiometrics\(/)
  })
})
