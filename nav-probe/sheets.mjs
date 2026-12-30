// Gathers what every emulator left into one folder: one rows.json, a table, and two contact sheets per Android
// version, one of whole screens and one of the bars alone. It needs ImageMagick.
//
//   node nav-probe/sheets.mjs <in folder> <out folder>
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { APIS, plan } from './lib/plan.mjs'

const [from, to] = process.argv.slice(2, 4).map(p => resolve(p))
mkdirSync(join(to, 'sheets'), { recursive: true })
const appFile = join(from, 'nav-app', 'app.json')
const app = existsSync(appFile) ? JSON.parse(readFileSync(appFile, 'utf8')) : null

const montage = (tiles, columns, title, target) =>
  execFileSync('montage', [
    ...tiles, '-tile', `${columns}x`, '-geometry', '+10+10', '-background', '#a9a9a9', '-fill', '#101010',
    '-font', 'DejaVu-Sans', '-pointsize', '13', '-title', title, '-quality', '88', target,
  ], { maxBuffer: 1 << 26 })

const said = r => (r.status === 'OK' ? `${r.verdict} ${r.contrast}  bar ${r.barColour}  button ${r.buttonColour ?? 'none'}` : r.status)
const all = []
const problems = []
for (const api of APIS) {
  const dir = join(from, `nav-part-${api}`)
  const file = join(dir, 'rows.json')
  let phone = { notes: ['this version left no rows'], rows: plan(api).map(r => ({ ...r, status: 'MISSING', verdict: null, problems: ['the job left no rows'] })) }
  if (existsSync(file)) {
    phone = JSON.parse(readFileSync(file, 'utf8'))
    cpSync(dir, join(to, `api${api}`), { recursive: true })
  }
  all.push(...phone.rows)
  problems.push(...phone.notes.map(text => `API ${api}: ${text.slice(0, 500)}`))
  const taken = phone.rows.filter(r => r.file && existsSync(join(dir, r.file)))
  if (!taken.length) {
    continue
  }
  const short = r => r.name.replace(`api${api}-`, '')
  const title = `API ${api}   app ${app?.sha?.slice(0, 8) ?? 'unknown'}`
  const shown = r => r.bar?.rect
  try {
    montage(taken.flatMap(r => ['(', join(dir, r.file), '-resize', '320x', '-set', 'label', `${short(r)}\n${said(r)}`, ')']), 6, title, join(to, 'sheets', `api${api}-screens.jpg`))
    montage(taken.filter(shown).flatMap(r => {
      const { left, top, right, bottom } = r.bar.rect
      // Some of the page stays above the bar, so the seam between the two is in the picture.
      const seam = 60
      return ['(', join(dir, r.file), '-crop', `${right - left}x${bottom - top + seam}+${left}+${top - seam}`, '+repage', '-resize', '620x', '-set', 'label', `${short(r)}   ${said(r)}`, ')']
    }), 3, `${title}   the bar, with a little of the page above it`, join(to, 'sheets', `api${api}-bars.jpg`))
  } catch (err) {
    problems.push(`API ${api}: no contact sheet, ${String(err.message).slice(0, 300)}`)
  }
}

const count = status => all.filter(r => r.status === status).length
const totals = { owed: all.length, ok: count('OK'), invalid: count('INVALID'), missing: count('MISSING') }
writeFileSync(join(to, 'rows.json'), JSON.stringify({ app, totals, rows: all }, null, 1))
const cell = value => String(value ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 300)
writeFileSync(join(to, 'rows.md'), [
  '# The navigation bar under the app', '',
  `The app is ${app?.sha ?? 'unknown'}. ${totals.owed} rows owed, ${totals.ok} read, ${totals.invalid} invalid, ${totals.missing} missing.`, '',
  '| row | phone | app | bar | button | contrast | verdict | what stands in the way |',
  '|---|---|---|---|---|---|---|---|',
  ...all.map(r => `| ${[r.name, r.phoneAsserted?.mode ?? '', r.app ?? 'system Settings', r.barColour, r.buttonColour, r.contrast, r.verdict ?? r.status, (r.problems ?? []).join('; ')].map(cell).join(' | ')} |`), '',
  '## Notes', '', ...problems.map(p => `- ${cell(p)}`), '',
].join('\n'))
console.log(JSON.stringify(totals))
