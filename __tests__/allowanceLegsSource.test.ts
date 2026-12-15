import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

// The legs file only ever makes the street sum smaller, so who writes it and who reads it is held here:
// the Add writes it once its send answered, streetHistory alone reads it, and the pending-send watch
// takes nothing from it (I23).

const SRC = join(__dirname, '..', 'src')
const spark = readFileSync(join(SRC, 'wallet', 'spark.ts'), 'utf8')
const legs = readFileSync(join(SRC, 'wallet', 'allowanceLegs.ts'), 'utf8')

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

const callers = (pattern: RegExp): string[] =>
  functions()
    .filter(fn => pattern.test(fn.body))
    .map(fn => fn.name)
    .sort()

// A removal drops the wallet's file, and only spark.ts reads or writes it.
test('only spark.ts imports the legs file, and the removal only its forget', () => {
  const importers = sourceFiles(SRC)
    .filter(file => /from '\.\/allowanceLegs'|from '\.\.\/wallet\/allowanceLegs'/.test(readFileSync(file, 'utf8')))
    .map(file => relative(SRC, file))
    .sort()
  expect(importers).toEqual(['wallet/spark.ts', 'wallet/wallet.ts'])
  const named = readFileSync(join(SRC, 'wallet/wallet.ts'), 'utf8').match(/import \{([^}]*)\} from '\.\/allowanceLegs'/)
  expect(named?.[1].trim()).toBe('forgetAllowanceLegs')
})

test('the Add is the one writer, and writes once its send answered', () => {
  expect(callers(/\bnoteAllowanceLeg\(/)).toEqual(['sparkAddToAllowance'])
  const add = body('sparkAddToAllowance')
  expect(add.indexOf('.sendPayment(')).toBeGreaterThan(-1)
  expect(add.indexOf('noteAllowanceLeg(')).toBeGreaterThan(add.indexOf('.sendPayment('))
  // A failed write leaves the Add counted and the send's status standing.
  expect(add.slice(add.indexOf('noteAllowanceLeg(') - 80, add.indexOf('noteAllowanceLeg('))).toMatch(/try \{/)
})

test('streetHistory is the one reader, and the pending-send watch filters nothing by it', () => {
  expect(callers(/\ballowanceLegIds\(/)).toEqual(['streetHistory'])
  expect(callers(/\bisAllowanceLeg\(/)).toEqual(['isAllowanceLeg', 'streetHistory'])
  expect(body('stillPendingSends')).not.toMatch(/allowanceLeg|isAllowanceLeg|legs/i)
})

// Both legs and the charging side take a wallet's id and refuse another wallet's before the SDK (I22).
test('both legs and the charging side refuse another wallet before anything else', () => {
  for (const name of [
    'sparkAddToAllowance',
    'sparkMoveFromAllowance',
    'sparkListGrantedToMe',
    'sparkPrepareCharge',
    'sparkCharge',
    'sparkResumeCharge',
    'sparkStartChargeOver',
    'sparkChargeAddress',
  ]) {
    const text = body(name)
    const opening = text.slice(text.indexOf('{') + 1).trimStart()
    expect({ name, first: opening.startsWith('requireConnected(walletId)') }).toEqual({ name, first: true })
  }
})

test('the file is written only through durableFile, and its read never rejects', () => {
  expect(legs).not.toMatch(/RNFS\.(writeFile|appendFile|moveFile|unlink|copyFile)\(/)
  expect(legs).toMatch(/writeDurable\(/)
  const read = legs.slice(legs.indexOf('export function allowanceLegIds'))
  expect(read).toMatch(/catch \{\s*return NONE/)
})
