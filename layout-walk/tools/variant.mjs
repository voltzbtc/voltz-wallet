// Puts one variant's app code in place: the src of its commit in configs.json, whole, with nothing of the other's
// left behind. The walk, the native code and the dependencies are this branch's for every variant, so it refuses
// two commits that differ in any of those. It replaces what src holds, so it is for a checkout with no edit there.
//
//   node layout-walk/tools/variant.mjs <before|after>
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { WALK, configs } from './plan.mjs'

const { variants } = configs
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: join(WALK, '..') })
const name = process.argv[2]
if (!variants[name]) {
  throw new Error(`no variant named "${name}", only ${Object.keys(variants).join(' and ')}`)
}

// What a photo cannot show: words about the code and its tests.
const UNSEEN = /^(src|docs|__tests__|__mocks__|layout-walk|\.github)\//
for (const commit of Object.values(variants)) {
  const others = git('diff', '--name-only', commit, 'HEAD').split('\n').filter(path => path && !UNSEEN.test(path))
  if (others.length) {
    throw new Error(`${commit} and this branch differ outside src, so one build does not serve both: ${others.join(', ')}`)
  }
}
git('restore', `--source=${variants[name]}`, '--staged', '--worktree', '--', 'src')
console.log(`src is ${name}, ${variants[name]}`)
