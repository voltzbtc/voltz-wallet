import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

// Private mode is turned off in one place only, the prepare path of the second account, which proves the
// account before it writes. A new writer of `false` anywhere in src fails here, and so does a write that
// moves out of that path or a live connection that stops turning private mode on.

const SRC = join(__dirname, '..', 'src')
const spark = readFileSync(join(SRC, 'wallet', 'spark.ts'), 'utf8')
const OFF = /sparkPrivateModeEnabled\s*:\s*false\b/
const EVERY_OFF = new RegExp(OFF.source, 'g')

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

test('src writes private mode off exactly once, in spark.ts', () => {
  const hits = sourceFiles(SRC).flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(EVERY_OFF)].map(() => relative(SRC, file)),
  )
  expect(hits).toEqual(['wallet/spark.ts'])
})

test('the one write sits in the prepare path, after the settings read', () => {
  const writers = functions().filter(fn => OFF.test(fn.body))
  expect(writers.map(fn => fn.name)).toEqual(['allowancePublic'])
  const body = writers[0].body
  expect(body.search(/\.getUserSettings\(/)).toBeGreaterThan(-1)
  expect(body.search(/\.getUserSettings\(/)).toBeLessThan(body.search(OFF))
  // Reached only from the opener, and there only for the prepare purpose.
  const callers = functions().filter(fn => fn.name !== 'allowancePublic' && /allowancePublic\(/.test(fn.body))
  expect(callers.map(fn => fn.name)).toEqual(['openAllowanceInTurn'])
  const calls = [...callers[0].body.matchAll(/if \(purpose === 'prepare'\) \{\s*await allowancePublic\(/g)]
  expect(calls).toHaveLength(2)
  expect([...callers[0].body.matchAll(/allowancePublic\(/g)]).toHaveLength(2)
})

test('the proof of the account comes before the write is reachable', () => {
  const opener = functions().find(fn => fn.name === 'openAllowanceInTurn')!.body
  const built = opener.search(/builder\.build\(\)/)
  const proof = opener.search(/isAllowanceIdentity\(/)
  const published = opener.search(/allowanceLive = connection/)
  expect(built).toBeGreaterThan(-1)
  expect(proof).toBeGreaterThan(built)
  expect(published).toBeGreaterThan(proof)
  expect(opener.slice(built).search(/allowancePublic\(/)).toBeGreaterThan(published - built)
})

test('the live connection still turns private mode on at every connect', () => {
  const keep = functions().find(fn => fn.name === 'keepPrivate')!.body
  expect(keep).toMatch(/sparkPrivateModeEnabled\s*:\s*true\b/)
  expect(keep).not.toMatch(OFF)
  const callers = functions().filter(fn => fn.name !== 'keepPrivate' && /keepPrivate\(/.test(fn.body))
  expect(callers.map(fn => fn.name)).toEqual(['openInstance'])
})
