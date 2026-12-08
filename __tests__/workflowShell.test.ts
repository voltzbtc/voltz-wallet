import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

// GitHub runs a step's script with bash -e, which never exits on a command negated with `!`, so a check
// written as `! grep ...` or `! cmp ...` lets the step pass whatever it finds. Every refusal in the
// workflows is an `if ...; then exit 1; fi` instead.
const dir = join(__dirname, '../.github/workflows')
const workflows = readdirSync(dir).filter(name => name.endsWith('.yml'))

test.each(workflows)('%s negates no command in a run script', name => {
  const negated = readFileSync(join(dir, name), 'utf8')
    .split('\n')
    .map((line, i) => ({ line: line.trim(), at: i + 1 }))
    .filter(({ line }) => /^! /.test(line))
  expect(negated).toEqual([])
})

test('the release refuses a .env that sets the debug partner id, and the Firebase placeholder', () => {
  const release = readFileSync(join(dir, 'release-android.yml'), 'utf8')
  expect(release).toContain("if grep -qE '^SATSFACTION_PARTNER_ID_DEV=.+' .env; then")
  expect(release).toMatch(/if cmp -s android\/app\/google-services\.json android\/app\/google-services\.example\.json; then[^\n]*exit 1; fi/)
  expect(workflows.length).toBeGreaterThan(3)
})
