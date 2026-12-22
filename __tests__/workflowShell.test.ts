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

// The reader key (docs/spark-notice.md) has one source, the release environment's variable, and reaches
// .env only after RELEASE_DOTENV is refused for naming it and the whole value is checked for shape.
test('the release appends the Spark reader key from its variable, after refusing any other source', () => {
  const release = readFileSync(join(dir, 'release-android.yml'), 'utf8')
  const at = (needle: string) => {
    const i = release.indexOf(needle)
    expect(i).toBeGreaterThan(-1)
    return i
  }
  expect(release).toContain('SPARK_READER: ${{ vars.SPARK_READER_PUBKEY }}')
  const written = at(`printf '%s\\n' "$DOTENV" > .env`)
  const named = at('if grep -q SPARK_READER_PUBKEY .env; then')
  const shaped = at('if ! [[ "$SPARK_READER" =~ ^0[23][0123456789abcdef]{64}$ ]]; then')
  const appended = at(`printf 'SPARK_READER_PUBKEY=%s\\n' "$SPARK_READER" >> .env`)
  expect(release.slice(named).split('\n')[0]).toMatch(/exit 1; fi$/)
  expect(release.slice(shaped).split('\n')[0]).toMatch(/exit 1; fi$/)
  expect(written < named && named < shaped && shaped < appended).toBe(true)
  expect(release.split('SPARK_READER_PUBKEY=').length).toBe(2)
})
