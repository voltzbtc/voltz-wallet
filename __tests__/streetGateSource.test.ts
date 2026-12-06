import { readFileSync } from 'fs'
import { join } from 'path'

// Every SDK call that takes money out of the wallet sits in a function of spark.ts that passes street
// protection and notes the spend before it, so a new call site fails here until it does the same or
// joins the exemptions with its reason.

const source = readFileSync(join(__dirname, '..', 'src', 'wallet', 'spark.ts'), 'utf8')

// The top level functions of spark.ts, each with its own text, up to the next one.
function functions(): { name: string; body: string }[] {
  const starts = [...source.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)]
  return starts.map((match, i) => ({
    name: match[1],
    body: source.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : source.length),
  }))
}

const SPENDS = /\.(sendPayment|lnurlPay|refundDeposit|recoverFunds)\(/

// Where a spend call may stand without passStreet before it, and why.
const EXEMPT: Record<string, string> = {
  // A conversion to the wallet's own address: the money stays in the wallet.
  sparkConfirmConvertLeg: 'converting',
}

describe('street protection in spark.ts (I1)', () => {
  const calling = functions().filter(fn => SPENDS.test(fn.body))

  it('finds the spend calls it guards', () => {
    expect(calling.map(fn => fn.name).sort()).toEqual([
      'sparkConfirmConvertLeg',
      'sparkConfirmLnurlPay',
      'sparkConfirmSend',
      'sparkConfirmSendHeld',
      'sparkRecoverFunds',
      'sparkRefundDeposit',
    ])
  })

  it.each(calling.filter(fn => !(fn.name in EXEMPT)).map(fn => [fn.name, fn.body]))(
    '%s passes the protection and notes the spend before the SDK',
    (_name, body) => {
      const call = body.search(SPENDS)
      const pass = Math.min(
        ...[/passStreet\(/, /takePrepared\(/, /passExit\(/].map(re => {
          const at = body.search(re)
          return at < 0 ? Infinity : at
        }),
      )
      const note = Math.min(
        ...[/noteStreet\(/, /sendHeld\(/, /passExit\(/].map(re => {
          const at = body.search(re)
          return at < 0 ? Infinity : at
        }),
      )
      expect(pass).toBeLessThan(call)
      expect(note).toBeLessThan(Infinity)
    },
  )

  it('takes a prepared send only after passStreet, and notes inside the held send before it signs', () => {
    const take = functions().find(fn => fn.name === 'takePrepared')?.body ?? ''
    expect(take.search(/passStreet\(/)).toBeGreaterThan(-1)
    expect(take.search(/passStreet\(/)).toBeLessThan(take.search(/preparedSends\.delete\(/))
    const held = functions().find(fn => fn.name === 'sendHeld')?.body ?? ''
    expect(held.search(/noteStreet\(/)).toBeGreaterThan(-1)
    expect(held.search(/noteStreet\(/)).toBeLessThan(held.search(/resend\(/))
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

  it('takes no PIN anywhere in the gate (I6)', () => {
    const gate = functions()
      .filter(fn => /^(passStreet|passExit|streetDecision|noteStreet|takePrepared)$/.test(fn.name))
      .map(fn => fn.body)
      .join('\n')
    expect(gate).not.toMatch(/pin/i)
  })
})
