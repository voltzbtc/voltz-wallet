import { existsSync, readFileSync } from 'fs'
import { dirname, join, relative } from 'path'

// Home's figure is account 1's and nothing else (I21). Account 2 lives behind spark.ts, so Home, the
// figure and the wallet and hook modules Home reads directly never import the feature's modules, never
// open account 2 and never list authorizations. The one exception is the removal, which drops the
// feature's files by their forget functions and reads nothing from them.

const SRC = join(__dirname, '..', 'src')
const HOME = join(SRC, 'screens', 'HomeScreen.tsx')
const HERO = join(SRC, 'wallet', 'heroFigure.ts')
const read = (file: string): string => readFileSync(file, 'utf8')

const FEATURE_MODULE = /from '(?:\.\/|\.\.\/wallet\/)(allowance(?:Store|Legs)?)'/g
const ACCOUNT2_REACH = /sparkListGranted|sparkOpenAllowanceAccount|sparkAllowanceRemovalCheck|SdkBuilder|withAccountNumber/

function resolve(from: string, spec: string): string {
  const base = join(dirname(from), spec)
  const found = ['.ts', '.tsx'].map(ext => base + ext).find(existsSync)
  if (!found) {
    throw new Error(`cannot resolve ${spec} from ${relative(SRC, from)}`)
  }
  return found
}

// The wallet and hook modules Home imports directly, but spark.ts, where account 2 lives.
function homeReads(): string[] {
  const specs = [...read(HOME).matchAll(/from '(\.\.\/(?:wallet|hooks)\/[^']+)'/g)].map(m => m[1])
  return [...new Set(specs)].map(spec => resolve(HOME, spec)).filter(file => !file.endsWith('/spark.ts'))
}

test('Home names nothing of the feature, and imports nothing of it from spark.ts', () => {
  const home = read(HOME)
  expect(home).not.toMatch(/[Aa]llowance|Granted/)
  const fromSpark = home.match(/import \{([^}]*)\} from '\.\.\/wallet\/spark'/)
  expect(fromSpark).not.toBeNull()
  expect(fromSpark![1]).not.toMatch(/[Aa]llowance|Granted/)
})

test('the modules Home reads directly never reach account 2, nor read the feature’s files', () => {
  const files = homeReads()
  expect(files.length).toBeGreaterThan(10)
  for (const file of [HERO, ...files]) {
    const text = read(file)
    expect({ file: relative(SRC, file), reach: text.match(ACCOUNT2_REACH)?.[0] }).toEqual({
      file: relative(SRC, file),
      reach: undefined,
    })
    const modules = [...text.matchAll(FEATURE_MODULE)].map(m => m[1])
    if (file.endsWith('/wallet/wallet.ts')) {
      // The removal drops the feature's files; it imports their forget and nothing else.
      expect(modules.sort()).toEqual(['allowanceLegs', 'allowanceStore'])
      const named = [...text.matchAll(/import \{([^}]*)\} from '\.\/allowance(?:Store|Legs)'/g)].map(m => m[1].trim())
      expect(named.sort()).toEqual(['forgetAllowanceLegs', 'forgetAllowanceStore'])
    } else {
      expect({ file: relative(SRC, file), modules }).toEqual({ file: relative(SRC, file), modules: [] })
    }
  }
})

test('the figure reads only account 1’s holdings', () => {
  const hero = read(HERO)
  expect([...hero.matchAll(/from '([^']+)'/g)].map(m => m[1])).toEqual(['./fiat'])
  const signature = hero.match(/export function heroRead\(\{([^}]*)\}: Holdings\)/)
  expect(signature).not.toBeNull()
  expect(
    signature![1]
      .split(',')
      .map(name => name.trim())
      .sort(),
  ).toEqual(['balanceSat', 'currency', 'rates', 'tokenFiat'])
})
