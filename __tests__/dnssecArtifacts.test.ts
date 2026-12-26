import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// scripts/dnssec-artifacts.mjs installs the native/dnssec artifacts that native/dnssec/artifacts.json
// pins, and installs nothing it could not check. Each test runs a copy of the script in a scratch
// checkout against a local server standing in for the GitHub release.

const ROOT = join(__dirname, '..')
const SCRIPT = 'scripts/dnssec-artifacts.mjs'
const MANIFEST = 'native/dnssec/artifacts.json'
const ARM64 = 'android/app/src/main/jniLibs/arm64-v8a/libvoltz_dnssec.so'
const X86 = 'android/app/src/main/jniLibs/x86/libvoltz_dnssec.so'
const XCFRAMEWORK = 'ios/VoltzDnssec/VoltzDnssec.xcframework'

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

let checkout: string
let server: Server
let served: Record<string, Buffer>
let requests: string[]

const xcframeworkArchive = (): Buffer => {
  const dir = mkdtempSync(join(tmpdir(), 'dnssec-xcf-'))
  mkdirSync(join(dir, 'VoltzDnssec.xcframework'))
  writeFileSync(join(dir, 'VoltzDnssec.xcframework', 'Info.plist'), '<plist/>')
  execFileSync('tar', ['-czf', join(dir, 'a.tar.gz'), '-C', dir, 'VoltzDnssec.xcframework'])
  const bytes = readFileSync(join(dir, 'a.tar.gz'))
  rmSync(dir, { recursive: true, force: true })
  return bytes
}

const ARTIFACTS: Record<string, Buffer> = {
  'VoltzDnssec.xcframework.tar.gz': xcframeworkArchive(),
  'libvoltz_dnssec-arm64-v8a.so': Buffer.from('arm64 library'),
  'libvoltz_dnssec-x86.so': Buffer.from('x86 library'),
}

const entries = [
  {
    name: 'VoltzDnssec.xcframework.tar.gz',
    install: 'ios/VoltzDnssec',
    unpack: 'VoltzDnssec.xcframework',
  },
  { name: 'libvoltz_dnssec-arm64-v8a.so', install: ARM64 },
  { name: 'libvoltz_dnssec-x86.so', install: X86 },
]

const pin = (
  hashes: Record<string, string | null> = {},
  release: string | null = 'dnssec-0.1.0-abc1234',
) =>
  writeFileSync(
    join(checkout, MANIFEST),
    JSON.stringify({
      repository: 'voltzbtc/voltz-wallet',
      release,
      files: entries.map(entry => ({
        ...entry,
        sha256: release === null ? null : hashes[entry.name] ?? sha256(ARTIFACTS[entry.name]),
      })),
    }),
  )

const run = (env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; out: string }> =>
  new Promise(resolve => {
    const child = spawn(process.execPath, [join(checkout, SCRIPT)], {
      env: {
        ...process.env,
        DNSSEC_ARTIFACTS_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}/release`,
        ...env,
      },
    })
    let out = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (out += chunk))
    child.on('close', code => resolve({ code, out }))
  })

const place = (path: string, contents: string) => {
  mkdirSync(dirname(join(checkout, path)), { recursive: true })
  writeFileSync(join(checkout, path), contents)
}

const at = (path: string) => join(checkout, path)

beforeAll(done => {
  server = createServer((request, response) => {
    requests.push(request.url ?? '')
    const name = (request.url ?? '').replace(/^\/release\//, '')
    const body = served[name]
    response.statusCode = body ? 200 : 404
    response.end(body ?? 'not found')
  })
  server.listen(0, '127.0.0.1', done)
})

afterAll(done => {
  server.close(() => done())
})

beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), 'dnssec-artifacts-'))
  mkdirSync(join(checkout, 'scripts'))
  mkdirSync(join(checkout, 'native/dnssec'), { recursive: true })
  copyFileSync(join(ROOT, SCRIPT), join(checkout, SCRIPT))
  served = { ...ARTIFACTS }
  requests = []
})

afterEach(() => {
  rmSync(checkout, { recursive: true, force: true })
})

test('with no release pinned nothing is fetched and an earlier copy is removed', async () => {
  pin({}, null)
  place(ARM64, 'left by an earlier pin')
  place(`${XCFRAMEWORK}/Info.plist`, '<plist/>')
  const { code, out } = await run()
  expect(code).toBe(0)
  expect(out).toContain('no release pinned')
  expect(requests).toEqual([])
  expect(existsSync(at(ARM64))).toBe(false)
  expect(existsSync(at(XCFRAMEWORK))).toBe(false)
})

test('pinned files are installed when their hashes match, and a second run fetches nothing', async () => {
  pin()
  const first = await run()
  expect(first.code).toBe(0)
  expect(readFileSync(at(ARM64), 'utf8')).toBe('arm64 library')
  expect(readFileSync(at(X86), 'utf8')).toBe('x86 library')
  expect(readFileSync(at(`${XCFRAMEWORK}/Info.plist`), 'utf8')).toBe('<plist/>')
  expect(requests).toHaveLength(3)
  requests = []
  const second = await run()
  expect(second.code).toBe(0)
  expect(requests).toEqual([])
})

test('a file whose hash differs from the pin is not installed, and an older copy goes with it', async () => {
  pin({ 'libvoltz_dnssec-arm64-v8a.so': sha256(Buffer.from('another build')) })
  place(ARM64, 'left by an earlier pin')
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('libvoltz_dnssec-arm64-v8a.so hashes to')
  expect(existsSync(at(ARM64))).toBe(false)
  expect(existsSync(`${at(ARM64)}.download`)).toBe(false)
  // The others still match their pins.
  expect(readFileSync(at(X86), 'utf8')).toBe('x86 library')
})

test('a copy already in place from another pin is replaced', async () => {
  pin()
  place(ARM64, 'an older build')
  place(`${XCFRAMEWORK}/Old.plist`, 'older')
  const { code } = await run()
  expect(code).toBe(0)
  expect(readFileSync(at(ARM64), 'utf8')).toBe('arm64 library')
  expect(existsSync(at(`${XCFRAMEWORK}/Old.plist`))).toBe(false)
  expect(requests).toHaveLength(3)
})

test('an archive without the xcframework leaves neither the archive nor a framework behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dnssec-empty-'))
  writeFileSync(join(dir, 'other.txt'), 'not a framework')
  execFileSync('tar', ['-czf', join(dir, 'a.tar.gz'), '-C', dir, 'other.txt'])
  served['VoltzDnssec.xcframework.tar.gz'] = readFileSync(join(dir, 'a.tar.gz'))
  rmSync(dir, { recursive: true, force: true })
  pin({ 'VoltzDnssec.xcframework.tar.gz': sha256(served['VoltzDnssec.xcframework.tar.gz']) })
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('holds no VoltzDnssec.xcframework')
  expect(existsSync(at('ios/VoltzDnssec/VoltzDnssec.xcframework.tar.gz'))).toBe(false)
  expect(existsSync(at(XCFRAMEWORK))).toBe(false)
})

test('a release that is not there fails the setup and installs nothing', async () => {
  pin()
  served = {}
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('answered 404')
  expect(existsSync(at(ARM64))).toBe(false)
  expect(existsSync(at(XCFRAMEWORK))).toBe(false)
})

test('a manifest that pins a release without hashes is refused before any download', async () => {
  pin({}, 'dnssec-0.1.0-abc1234')
  const manifest = JSON.parse(readFileSync(at(MANIFEST), 'utf8'))
  manifest.files[1].sha256 = null
  writeFileSync(at(MANIFEST), JSON.stringify(manifest))
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('malformed')
  expect(requests).toEqual([])
})

// The manifest names the places it writes and the release it reads, so each is held to its shape
// before anything is fetched.
const edit = (
  change: (manifest: { release: string | null; files: Record<string, unknown>[] }) => void,
) => {
  const manifest = JSON.parse(readFileSync(at(MANIFEST), 'utf8'))
  change(manifest)
  writeFileSync(at(MANIFEST), JSON.stringify(manifest))
}

test.each([
  ['a parent directory', '../outside/libvoltz_dnssec.so'],
  ['a parent directory inside the path', 'android/../../outside/libvoltz_dnssec.so'],
  ['an absolute path', '/tmp/outside/libvoltz_dnssec.so'],
  ['an empty path', ''],
  ['no path', null],
])('an install place with %s is refused before any download', async (_why, install) => {
  pin()
  edit(manifest => {
    manifest.files[1].install = install
  })
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('malformed')
  expect(requests).toEqual([])
})

test.each([
  ['a tag of another release', 'v0.1.0'],
  ['a path', 'dnssec-0.1.0/../../other'],
  ['a query', 'dnssec-0.1.0?x=1'],
])('a release that is %s is refused before any download', async (_why, release) => {
  pin()
  edit(manifest => {
    manifest.release = release
  })
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('is not a dnssec release tag')
  expect(requests).toEqual([])
})

test.each([
  ['a parent directory', '../VoltzDnssec.xcframework'],
  ['a path', 'nested/VoltzDnssec.xcframework'],
])('an unpack name that is %s is refused before any download', async (_why, unpack) => {
  pin()
  edit(manifest => {
    manifest.files[0].unpack = unpack
  })
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('malformed')
  expect(requests).toEqual([])
})

// A manifest that cannot be read vouches for nothing, so no build may link a copy an earlier pin left.
test.each([
  ['is not JSON', () => writeFileSync(at(MANIFEST), '{')],
  [
    'pins a release without hashes',
    () =>
      edit(manifest => {
        manifest.files[2].sha256 = null
      }),
  ],
])('a manifest that %s removes every copy already in place', async (_why, spoil) => {
  pin()
  expect((await run()).code).toBe(0)
  spoil()
  requests = []
  const { code, out } = await run()
  expect(code).toBe(1)
  expect(out).toContain('every copy of the verifier is removed')
  expect(requests).toEqual([])
  expect(existsSync(at(ARM64))).toBe(false)
  expect(existsSync(at(X86))).toBe(false)
  expect(existsSync(at(XCFRAMEWORK))).toBe(false)
  expect(existsSync(at('ios/VoltzDnssec/VoltzDnssec.xcframework.tar.gz'))).toBe(false)
})

test('an xcframework gone from beside its archive is installed again', async () => {
  pin()
  expect((await run()).code).toBe(0)
  rmSync(at(XCFRAMEWORK), { recursive: true, force: true })
  requests = []
  const { code } = await run()
  expect(code).toBe(0)
  expect(requests).toEqual(['/release/VoltzDnssec.xcframework.tar.gz'])
  expect(readFileSync(at(`${XCFRAMEWORK}/Info.plist`), 'utf8')).toBe('<plist/>')
})

// A tar that makes the framework's directory and dies with the run before filling it, as a setup
// interrupted mid unpack does. What it leaves must not pass for an installed framework.
test('an unpack cut short by the run dying is installed whole on the next run', async () => {
  pin()
  const bin = mkdtempSync(join(tmpdir(), 'dnssec-tar-'))
  writeFileSync(
    join(bin, 'tar'),
    '#!/bin/sh\nmkdir -p "$4/VoltzDnssec.xcframework"\nkill -9 $PPID\n',
    { mode: 0o755 },
  )
  try {
    const cut = await run({ PATH: `${bin}:${process.env.PATH}` })
    expect(cut.code).toBeNull()
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
  requests = []
  const { code } = await run()
  expect(code).toBe(0)
  expect(requests).toContain('/release/VoltzDnssec.xcframework.tar.gz')
  expect(readFileSync(at(`${XCFRAMEWORK}/Info.plist`), 'utf8')).toBe('<plist/>')
  expect(existsSync(at('ios/VoltzDnssec/VoltzDnssec.xcframework.tar.gz.download'))).toBe(false)
  expect(existsSync(at('ios/VoltzDnssec/VoltzDnssec.xcframework.tar.gz.unpack'))).toBe(false)
})

test('the workflow publishes to the repository the manifest downloads from, and to no other', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/dnssec-artifacts.yml'), 'utf8')
  const publish = workflow.slice(workflow.indexOf('\n  publish:'))
  expect(publish).toContain('gh release create')
  // gh publishes to GH_REPO, and the one place it is set reads the manifest and refuses a run in
  // any other repository.
  expect(workflow.match(/GH_REPO\s*[:=]/g)).toEqual(['GH_REPO='])
  expect(publish).toContain(`GH_REPO=$(jq -r .repository ${MANIFEST})`)
  expect(publish).toMatch(/if \[ "\$GH_REPO" != "\$GITHUB_REPOSITORY" \]; then\n.*\n\s*exit 1\n/)
  expect(publish.indexOf('export GH_REPO')).toBeLessThan(publish.indexOf('gh release create'))
  // gh takes the repository as `-R x`, `--repo x` and `--repo=x`.
  expect(workflow).not.toMatch(/(?:-R|--repo)[\s=]/)
})

// A release created without --latest=false becomes the repository's latest release, ahead of the app's own,
// and the releases page then offers a native library where a person looks for the app.
test('the verifier release never takes the latest release from the app', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/dnssec-artifacts.yml'), 'utf8')
  const creates = workflow.match(/gh release create[^\n]*/g) ?? []
  expect(creates.length).toBeGreaterThan(0)
  for (const line of creates) {
    expect(line).toContain('--latest=false')
  }
})

test('the repository manifest is well formed and every place it installs to stays out of git', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8'))
  expect(manifest.repository).toBe('voltzbtc/voltz-wallet')
  const pinned = manifest.release !== null
  for (const file of manifest.files) {
    expect(file.sha256 === null ? !pinned : /^[0-9a-f]{64}$/.test(file.sha256)).toBe(true)
    // The copies a run downloads and unpacks aside, which a run cut short leaves, stay out too.
    const placed = file.unpack
      ? [
          `${file.install}/${file.unpack}/`,
          `${file.install}/${file.name}`,
          `${file.install}/${file.name}.download`,
          `${file.install}/${file.name}.unpack/`,
        ]
      : [file.install, `${file.install}.download`]
    for (const path of placed) {
      expect(() =>
        execFileSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: ROOT }),
      ).not.toThrow()
    }
  }
  // The four ABIs the Android build compiles for (reactNativeArchitectures).
  const gradleProperties = readFileSync(join(ROOT, 'android/gradle.properties'), 'utf8')
  const abis = gradleProperties.match(/^reactNativeArchitectures=(.*)$/m)?.[1].split(',')
  const installed = manifest.files
    .filter((file: { unpack?: string }) => !file.unpack)
    .map((file: { install: string }) => file.install.split('/')[5])
  expect(installed.sort()).toEqual(abis?.sort())
  // A release ships fewer (releaseArchitectures), and each of them needs its library.
  const releaseAbis = gradleProperties.match(/^releaseArchitectures=(.*)$/m)?.[1].split(',') ?? []
  expect(releaseAbis.length).toBeGreaterThan(0)
  for (const abi of releaseAbis) {
    expect(installed).toContain(abi)
  }
})

// The link check means something only with the linker the app ships from, and ios-check.yml builds the
// app with it. Each workflow names its Xcode by hand, so one can move without the other.
test('the workflow links the framework with the Xcode the app is built with', () => {
  const xcodes = (name: string) => {
    const workflow = readFileSync(join(ROOT, '.github/workflows', name), 'utf8')
    return [...new Set(workflow.match(/^ *DEVELOPER_DIR: .+$/gm)?.map((line) => line.trim()))]
  }
  expect(xcodes('ios-check.yml')).toHaveLength(1)
  expect(xcodes('dnssec-artifacts.yml')).toEqual(xcodes('ios-check.yml'))
})
