import React from 'react'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { join, posix } from 'path'
import ReactTestRenderer from 'react-test-renderer'
import { Path } from 'react-native-svg'
import type QRCodeType from 'react-native-qrcode-svg'

// The release bundles carry no css-select and no domutils, and scripts/audit-gate.mjs clears two domutils
// advisories on that. metro.config.js keeps them out by answering one import of react-native-qrcode-svg
// with an empty module. The suite holds that rule, and that no other path to the code exists in what is
// installed, so a dependency bump that opens one fails here rather than shipping it under the clearance.

// What Metro's empty module gives the package's entry.
jest.mock('react-native-qrcode-svg/src/LogoSVG', () => ({}))
// metro-config requires it for a YAML config file, which this project has none of. The react-native
// environment resolves its browser build, an ES module Jest cannot load.
jest.mock('yaml', () => ({}))

const ROOT = join(__dirname, '..')
const QR = 'node_modules/react-native-qrcode-svg'
// The package itself, which the suite otherwise replaces with __mocks__/react-native-qrcode-svg.tsx.
const QRCode = jest.requireActual<{ default: typeof QRCodeType }>('react-native-qrcode-svg').default
const { resolveRequest } = require('../metro.config.js').resolver

const PASSED_ON = { type: 'sourceFile', filePath: '/resolved/by/metro.js' }

function resolve(originModulePath: string, moduleName: string, platform = 'ios') {
  const context = { originModulePath, resolveRequest: jest.fn(() => PASSED_ON) }
  const answer = resolveRequest(context, moduleName, platform)
  return { answer, context, metro: context.resolveRequest.mock.calls as unknown[][] }
}

type Source = { name: string; text: string }

function sources(dir: string): Source[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
    const name = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(name)
    }
    return /(?<!\.d)\.[cm]?[jt]sx?$/.test(name) ? [{ name, text: readFileSync(join(ROOT, name), 'utf8') }] : []
  })
}

// Every module a file asks for by a literal name: import, export from, require and import().
function requests(text: string): string[] {
  return [...text.matchAll(/\b(?:from|import|require)\s*\(?\s*['"]([^'"\n]+)['"]/g)].map(found => found[1])
}

// Where a request lands, as a path from the root: a relative one from the file that asks, and any other
// in node_modules.
function target(file: string, request: string): string {
  return request.startsWith('.') ? posix.join(posix.dirname(file), request) : `node_modules/${request}`
}

// The CSS half of react-native-svg in each of its builds, and the two packages behind it.
const CSS_CODE =
  /(?:^|\/)node_modules\/(?:css-select|domutils|react-native-svg\/(?:(?:src|lib\/\w+)\/)?css)(?:[./]|$)/

// The files that ask for the CSS code from outside it. A file with neither word asks for none of it, and
// leaving it out first keeps the read of every runtime package short.
function doorsToCss(files: Source[]): string[] {
  return files
    .filter(file => /css|domutils/.test(file.text) && !CSS_CODE.test(file.name))
    .filter(file => requests(file.text).some(request => CSS_CODE.test(target(file.name, request))))
    .map(file => file.name)
}

const app: Source[] = [
  ...sources('src'),
  ...sources('specs'),
  ...['App.tsx', 'index.js'].map(name => ({ name, text: readFileSync(join(ROOT, name), 'utf8') })),
]

describe('the import metro.config.js leaves out', () => {
  test.each([
    ['ios', '/work/app/node_modules/react-native-qrcode-svg/src/index.js'],
    ['android', '/work/app/node_modules/react-native-qrcode-svg/src/index.js'],
    ['android', 'C:\\work\\app\\node_modules\\react-native-qrcode-svg\\src\\index.js'],
  ])('is empty on %s from %s', (platform, origin) => {
    const { answer, metro } = resolve(origin, './LogoSVG', platform)
    expect(answer).toEqual({ type: 'empty' })
    expect(metro).toEqual([])
  })

  test.each([
    ['a LogoSVG of the app', '/work/app/src/components/Card.tsx', './LogoSVG'],
    ['a LogoSVG of another package', '/work/app/node_modules/other/src/index.js', './LogoSVG'],
    ['a package whose name starts the same', '/work/app/node_modules/react-native-qrcode-svg-plus/index.js', './LogoSVG'],
    ['a folder of that name outside node_modules', '/work/react-native-qrcode-svg/src/index.js', './LogoSVG'],
    ['the package asking for its matrix', '/work/app/node_modules/react-native-qrcode-svg/src/index.js', './genMatrix'],
    ['the package asking for react-native-svg', '/work/app/node_modules/react-native-qrcode-svg/src/index.js', 'react-native-svg'],
    ['the app asking for the package', '/work/app/src/screens/ReceiveSpark.tsx', 'react-native-qrcode-svg'],
  ])('is not %s', (_case, origin, moduleName) => {
    const { answer, context, metro } = resolve(origin, moduleName, 'android')
    expect(answer).toBe(PASSED_ON)
    expect(metro).toEqual([[context, moduleName, 'android']])
  })

  test('is still the one way into LogoSVG in the installed package', () => {
    expect(existsSync(join(ROOT, QR, 'src/LogoSVG/index.native.js'))).toBe(true)
    const inside = (path: string) => path.startsWith(`${QR}/src/LogoSVG`)
    const asking = sources(QR)
      .filter(file => !inside(file.name) && !/\/(?:__tests__|__mocks__|Example)\//.test(file.name))
      .flatMap(file => requests(file.text).map(request => ({ file: file.name, request })))
      .filter(({ file, request }) => inside(target(file, request)))
    expect(asking).toEqual([{ file: `${QR}/src/index.js`, request: './LogoSVG' }])
    for (const { file, request } of asking) {
      expect(resolve(join(ROOT, file), request).answer).toEqual({ type: 'empty' })
    }
  })
})

describe('what the empty module costs', () => {
  const render = (element: React.ReactElement) => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(element)
    })
    return tree
  }

  test('a code draws with no LogoSVG, with and without an image in the middle', () => {
    const plain = render(<QRCode value="lnbc21u1voltz" size={210} />).root.findAllByType(Path)
    expect(plain.map(path => path.props.d)).toEqual([expect.stringMatching(/^M/)])
    const image = render(<QRCode value="lnbc21u1voltz" size={210} logo={{ uri: 'logo.png' }} />)
    expect(image.root.findAllByType(Path)[0].props.d).toBe(plain[0].props.d)
  })

  test('only a code given logoSVG fails to draw', () => {
    const silence = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<QRCode value="lnbc21u1voltz" logoSVG="<svg/>" />)).toThrow(/type is invalid/)
    silence.mockRestore()
  })

  test('no file of the app passes logoSVG or asks for the CSS code', () => {
    expect(app.length).toBeGreaterThan(300)
    expect(app.filter(file => file.text.includes('<QRCode')).length).toBeGreaterThan(0)
    expect(app.filter(file => /\blogoSVG\b/.test(file.text)).map(file => file.name)).toEqual([])
    expect(doorsToCss(app)).toEqual([])
  })
})

// The lock marks what only development installs. Everything else is read whole, Node-only code included,
// since the source alone cannot say what Metro would leave out.
test('no other runtime dependency asks for the CSS code', () => {
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { dev?: boolean }>
  }
  const runtime = Object.keys(lock.packages).filter(
    path => path !== '' && !lock.packages[path].dev && existsSync(join(ROOT, path)),
  )
  expect(runtime).toEqual(expect.arrayContaining(['node_modules/css-select', 'node_modules/domutils', 'node_modules/react-native-svg', QR]))
  let read = 0
  const doors = runtime.flatMap(path => {
    const files = sources(path)
    read += files.length
    return doorsToCss(files)
  })
  expect(read).toBeGreaterThan(5000)
  expect(doors).toEqual([`${QR}/src/LogoSVG/index.native.js`])
})

test('the scan sees each way into the CSS code', () => {
  const doors = (name: string, text: string) => doorsToCss([{ name, text }])
  const file = 'node_modules/other/index.js'
  expect(doors(file, "import { SvgCss } from 'react-native-svg/css'")).toEqual([file])
  expect(doors(file, 'export * from "react-native-svg/lib/module/css/index"')).toEqual([file])
  expect(doors(file, 'var select=require("css-select")')).toEqual([file])
  expect(doors(file, "const utils = await import('domutils')")).toEqual([file])
  expect(doors('node_modules/react-native-svg/src/index.ts', "export { SvgCss } from './css'")).toHaveLength(1)
  expect(doors('node_modules/react-native-svg/src/css/css.tsx', "import cssSelect from 'css-select'")).toEqual([])
  expect(doors(file, "import Svg from 'react-native-svg'")).toEqual([])
})
