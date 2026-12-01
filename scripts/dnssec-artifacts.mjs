#!/usr/bin/env node
// Installs the prebuilt native/dnssec artifacts that native/dnssec/artifacts.json pins: the
// xcframework for iOS and one libvoltz_dnssec.so per Android ABI. The release they come from is made
// only by .github/workflows/dnssec-artifacts.yml on main, and a commit moves the pin after review.
//
// Fails closed. Every file is downloaded beside its place, hashed, and moved in only when the SHA-256
// matches the pin; a mismatch or a missing release installs nothing for that file, removes any copy
// already there, and exits 1. A manifest that cannot be read names no place to trust, so every place a
// build looks for the verifier is cleared and the script exits 1. A copy already in place is hashed
// again on every run, so a pin that moves replaces it, which the Breez SDK's own fetch does not do. An
// archive is unpacked aside and moved in whole before the archive itself is kept, so a run cut short
// leaves nothing the next run keeps. With no release pinned, the artifacts are removed and the build
// goes without the verifier, as the app expects.
//
// DNSSEC_ARTIFACTS_BASE replaces the release URL, for the tests. The hashes still come from the
// manifest, so it cannot change what gets installed.
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MANIFEST = 'native/dnssec/artifacts.json'

const fail = message => {
  console.error(`dnssec-artifacts: ${message}`)
  process.exitCode = 1
}

const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex')

const inside = path =>
  typeof path === 'string' &&
  path.length > 0 &&
  !isAbsolute(path) &&
  !normalize(path).split(/[\\/]/).includes('..')

const readManifest = () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8'))
  const pinned = manifest.release !== null
  if (pinned && !/^dnssec-[0-9a-z.-]+$/.test(manifest.release)) {
    throw new Error(`release ${JSON.stringify(manifest.release)} is not a dnssec release tag`)
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(manifest.repository) || !Array.isArray(manifest.files)) {
    throw new Error('the manifest has no repository or no files')
  }
  for (const file of manifest.files) {
    const named = /^[\w.-]+$/.test(file.name) && inside(file.install)
    const unpack = file.unpack === undefined || /^[\w.-]+$/.test(file.unpack)
    const hashed = pinned ? /^[0-9a-f]{64}$/.test(file.sha256) : file.sha256 === null
    if (!named || !unpack || !hashed) {
      throw new Error(`entry ${JSON.stringify(file.name)} is malformed`)
    }
  }
  return manifest
}

// What a file puts in place, and where its own copy lives so the next run can hash it again.
const placesOf = file => {
  const install = join(ROOT, file.install)
  return file.unpack
    ? { kept: join(install, file.name), installed: join(install, file.unpack) }
    : { kept: install, installed: install }
}

const remove = file => {
  const { kept, installed } = placesOf(file)
  rmSync(installed, { recursive: true, force: true })
  rmSync(kept, { force: true })
}

// Where a build finds the verifier, whatever a manifest says: the Podfile names the pod only when the
// xcframework is there, and Android loads libvoltz_dnssec.so from any ABI directory of jniLibs. These
// are the places .gitignore keeps out of git.
const IOS_DIR = 'ios/VoltzDnssec'
const JNI_LIBS = 'android/app/src/main/jniLibs'

const listed = dir => {
  try {
    return readdirSync(join(ROOT, dir))
  } catch {
    return []
  }
}

const removeEveryCopy = () => {
  rmSync(join(ROOT, IOS_DIR, 'VoltzDnssec.xcframework'), { recursive: true, force: true })
  for (const name of listed(IOS_DIR).filter(entry => entry.endsWith('.tar.gz'))) {
    rmSync(join(ROOT, IOS_DIR, name), { force: true })
  }
  for (const abi of listed(JNI_LIBS)) {
    rmSync(join(ROOT, JNI_LIBS, abi, 'libvoltz_dnssec.so'), { force: true })
  }
}

const download = async (url, to) => {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`)
  }
  writeFileSync(to, Buffer.from(await response.arrayBuffer()))
}

const install = async (file, base) => {
  const { kept, installed } = placesOf(file)
  if (existsSync(kept) && existsSync(installed) && sha256(kept) === file.sha256) {
    return 'kept'
  }
  remove(file)
  mkdirSync(dirname(kept), { recursive: true })
  const partial = `${kept}.download`
  // The kept archive is what the check above reads as a whole tree, so it is moved in last: an unpack
  // cut short, by a failure or by the process dying, leaves no archive to keep.
  const unpacking = `${kept}.unpack`
  const clearAside = () => {
    rmSync(partial, { force: true })
    rmSync(unpacking, { recursive: true, force: true })
  }
  clearAside()
  try {
    await download(`${base}/${file.name}`, partial)
    const actual = sha256(partial)
    if (actual !== file.sha256) {
      throw new Error(`${file.name} hashes to ${actual}, the manifest pins ${file.sha256}`)
    }
    if (file.unpack) {
      mkdirSync(unpacking)
      execFileSync('tar', ['-xzf', partial, '-C', unpacking], { stdio: 'ignore' })
      if (!existsSync(join(unpacking, file.unpack))) {
        throw new Error(`${file.name} holds no ${file.unpack}`)
      }
      renameSync(join(unpacking, file.unpack), installed)
      rmSync(unpacking, { recursive: true, force: true })
    }
    renameSync(partial, kept)
    return 'installed'
  } catch (error) {
    clearAside()
    remove(file)
    throw error
  }
}

const main = async () => {
  let manifest
  try {
    manifest = readManifest()
  } catch (error) {
    removeEveryCopy()
    fail(`${MANIFEST}: ${error.message}; every copy of the verifier is removed`)
    return
  }
  if (manifest.release === null) {
    manifest.files.forEach(remove)
    console.log(
      'dnssec-artifacts: no release pinned, so the build goes without the DNSSEC verifier and names are read as before.',
    )
    return
  }
  const base =
    process.env.DNSSEC_ARTIFACTS_BASE ??
    `https://github.com/${manifest.repository}/releases/download/${manifest.release}`
  for (const file of manifest.files) {
    try {
      const outcome = await install(file, base)
      console.log(`dnssec-artifacts: ${file.name} ${outcome}`)
    } catch (error) {
      fail(`${error.message}; ${file.install} is left without it`)
    }
  }
}

await main()
