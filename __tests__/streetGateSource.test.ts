import { readFileSync } from 'fs'
import { join } from 'path'

// Every SDK call that takes money out of the wallet sits in a function of spark.ts that passes street
// protection before it, and passing decides and notes the spend in one turn of the guard (admitSend), so
// a new call site fails here until it does the same or joins the exemptions with its reason.

const source = readFileSync(join(__dirname, '..', 'src', 'wallet', 'spark.ts'), 'utf8')

// The top level functions of spark.ts, each with its own text, up to the next one.
function functions(): { name: string; body: string }[] {
  const starts = [...source.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)]
  return starts.map((match, i) => ({
    name: match[1],
    body: source.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : source.length),
  }))
}

const SPENDS = /\.(sendPayment|sendBatch|lnurlPay|refundDeposit|recoverFunds)\(/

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

  it('takes no PIN anywhere in the gate (I6)', () => {
    const gate = functions()
      .filter(fn => /^(passStreet|passExit|streetReads|streetPrecheck|takePrepared)$/.test(fn.name))
      .map(fn => fn.body)
      .join('\n')
    expect(gate).not.toMatch(/pin/i)
  })
})
