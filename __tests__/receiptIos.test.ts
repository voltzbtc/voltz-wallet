import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRINT_ANSWERS } from '../src/wallet/receiptOut'

// The iOS half of the receipt's native side, read from its source where Jest cannot run it. Each check
// also finds something it must find, so a path or a pattern that drifts fails instead of passing on an
// empty match. ios/VoltzWalletTests/VoltzReceiptCoreTests.swift drives the core itself.

const ROOT = join(__dirname, '..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
// Comments name what the code must not do, so only code is searched.
const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const FOLDER = 'ios/VoltzWallet/Receipt'
const CORE = code(read(`${FOLDER}/VoltzReceiptCore.swift`))
const ADAPTER = code(read(`${FOLDER}/RCTNativeVoltzReceipt.mm`))
const TESTS = 'VoltzReceiptCoreTests.swift'

test('the module answers the name the spec asks for, under the class codegen maps', () => {
  const asked = /TurboModuleRegistry\.get<Spec>\('([^']+)'\)/.exec(read('specs/NativeVoltzReceipt.ts'))?.[1]
  expect(asked).toBe('NativeVoltzReceipt')
  expect(ADAPTER).toContain(`return @"${asked}";`)
  expect(ADAPTER).toContain('NativeVoltzReceiptSpecJSI')
  const className = JSON.parse(read('package.json')).codegenConfig.ios.modulesProvider[asked!]
  expect(ADAPTER).toContain(`@implementation ${className}`)
  expect(read(`${FOLDER}/RCTNativeVoltzReceipt.h`)).toContain(`@interface ${className} : NSObject <NativeVoltzReceiptSpec>`)
})

// A test file outside the test target runs nowhere, and the run stays green.
test('the app compiles every source of the module, and the tests compile the core and its cases', () => {
  const project = read('ios/VoltzWallet.xcodeproj/project.pbxproj')
  // The files a target compiles, by the id of its Sources phase, each followed to the file it names.
  const compiled = (phase: string): string[] => {
    const at = project.indexOf(`${phase} /* Sources */ = {`)
    expect(at).toBeGreaterThan(-1)
    const ids = project.slice(at, project.indexOf(');', at)).match(/\w{24}(?= \/\* [^*]+ in Sources)/g) ?? []
    return ids.map(id => {
      const ref = new RegExp(`${id} /\\*[^*]*\\*/ = \\{isa = PBXBuildFile; fileRef = (\\w{24})`).exec(project)?.[1]
      return new RegExp(`${ref} /\\*[^*]*\\*/ = \\{isa = PBXFileReference;[^}]*path = "?([^;"]+)`).exec(project)?.[1] ?? ''
    })
  }
  const swift = readdirSync(join(ROOT, FOLDER)).filter(file => file.endsWith('.swift'))
  expect(swift).toHaveLength(2)
  expect(compiled('13B07F871A680F5B00A75B9A')).toEqual(expect.arrayContaining([...swift, 'RCTNativeVoltzReceipt.mm']))
  expect(compiled('DF6EEC3A4C3E3DFBE2B658E8')).toEqual(expect.arrayContaining([...swift, TESTS]))
  expect(read(`ios/VoltzWalletTests/${TESTS}`)).toContain('XCTestCase')
})

test('the words a print goes over in are ones receiptOut.ts knows', () => {
  const said = [
    ...[...CORE.matchAll(/\bresolve\("(\w+)"\)/g)].map(match => match[1]),
    ...[...CORE.matchAll(/job\.answer\(([^\n]*)\)/g)].flatMap(match => match[1].match(/(?<=")\w+(?=")/g) ?? []),
  ]
  expect([...new Set(said)].sort()).toEqual(['cancelled', 'completed', 'failed', 'noAnswer', 'unavailable', 'unsent'])
  for (const word of said.filter(each => each !== 'unavailable')) {
    expect(PRINT_ANSWERS).toContain(word)
  }
})

// The privacy cover is a key-less window above the app's (docs/app-lock.md), so a presenter taken from the
// scene's topmost or key window could be the cover's own.
test('the sheets are presented from the window the app delegate holds, and from no other', () => {
  const source = CORE.slice(CORE.indexOf('static func topController()'))
  expect(source).toMatch(/UIApplication\.shared\.delegate\?\.window\?\?\.rootViewController/)
  expect(CORE).not.toMatch(/keyWindow|connectedScenes|\.windows\b/)
})
