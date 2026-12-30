// Gathers what every job left into one folder: the photos at 1400 px or less, a contact sheet per
// configuration and a manifest of every photo expected, taken, failed or missing. It needs ImageMagick.
//
//   node layout-walk/tools/sheets.mjs <in folder> <out folder>
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { configsFor, leftOut, metricsIn, photoName, screensFor } from './plan.mjs'

const [from, to] = process.argv.slice(2).map(p => resolve(p))
const SHEET_WIDTH = 2000
const GAP = 8
const LIMIT_BYTES = 110 * 1024 * 1024
const magick = (tool, args) => execFileSync(tool, args, { encoding: 'utf8', maxBuffer: 1 << 26 })

// A flat picture is a secure window or a dead display, whatever the words on screen said.
const FLAT = 0.004

function photo(source, target, quality) {
  magick('convert', [source, '-resize', '1400x1400>', '-strip', '-quality', String(quality), target])
  const [width, height, spread] = magick('identify', ['-format', '%w %h %[fx:standard_deviation]', target]).split(' ').map(Number)
  return { width, height, spread }
}

function sheet(config, shots, target) {
  const wide = shots.filter(s => s.size.width > s.size.height).length > shots.length / 2
  const phone = shots.every(s => Math.max(s.size.width, s.size.height) / Math.min(s.size.width, s.size.height) > 1.6)
  const columns = Math.min(wide ? 5 : phone ? 8 : 6, Math.max(shots.length, 3))
  const width = Math.floor(SHEET_WIDTH / columns) - GAP * 2
  const tiles = shots.flatMap(s => [
    '(', join(to, s.path), '-resize', `${width}x`, '-set', 'label', s.status === 'ok' ? s.name : `FAILED ${s.name}`, ')',
  ])
  const { window, insets } = config.metrics ?? {}
  const about = [config.name, config.device, config.runtime, window && `window ${window.width}x${window.height}`,
    insets && `insets ${['top', 'right', 'bottom', 'left'].map(side => Math.round(insets[side])).join('/')}`].filter(Boolean).join('   ')
  magick('montage', [
    ...tiles, '-tile', `${columns}x`, '-geometry', `+${GAP}+${GAP}`, '-background', '#d9d9d9', '-fill', '#101010',
    '-font', 'DejaVu-Sans', '-pointsize', '13', '-title', about, '-quality', '80', target,
  ])
}

// A run cut by its time limit leaves the report as the driver last wrote it, with the metrics still the
// text the page printed, or cut in the middle of a write.
function read(file) {
  try {
    const report = JSON.parse(readFileSync(file, 'utf8'))
    const metrics = typeof report.metrics === 'string' ? metricsIn(report.metrics) : report.metrics
    return { ...report, notes: report.notes ?? [], shots: report.shots ?? [], metrics: metrics?.window && metrics.insets ? metrics : null }
  } catch (err) {
    return { notes: [`its report could not be read: ${err.message}`], shots: [], metrics: null }
  }
}

const found = {}
const folders = dir => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [])
for (const part of folders(from)) {
  for (const name of folders(join(from, part))) {
    const file = join(from, part, name, 'report.json')
    const report = existsSync(file) && read(file)
    if (report) {
      found[name] = { dir: join(from, part, name), report }
    }
  }
}

const manifest = { leftOut, configurations: [] }
mkdirSync(join(to, 'sheets'), { recursive: true })
for (const platform of ['ios', 'android']) {
  for (const config of configsFor(platform)) {
    const { dir, report } = found[config.name] ?? { report: { notes: ['this configuration left no report'], shots: [] } }
    const entry = { ...report, name: config.name, platform, shots: [] }
    for (const { name } of screensFor(platform, config)) {
      const taken = report.shots.find(s => s.name === name)
      const shot = { name, status: 'missing', notes: ['never reached'], ...taken }
      const source = shot.file && join(dir, shot.file)
      if (source && existsSync(source)) {
        mkdirSync(join(to, 'photos', config.name), { recursive: true })
        shot.path = join('photos', config.name, `${photoName(platform, config, { name })}.jpg`)
        try {
          const { spread, ...size } = photo(source, join(to, shot.path), 80)
          shot.size = size
          if (spread < FLAT) {
            shot.status = 'failed'
            shot.notes = [...shot.notes, 'the photo is one flat colour']
          }
        } catch (err) {
          delete shot.path
          shot.status = 'missing'
          shot.notes = [...shot.notes, `the photo could not be opened: ${String(err.message).slice(0, 200)}`]
        }
      } else {
        shot.status = 'missing'
      }
      delete shot.file
      delete shot.image
      entry.shots.push(shot)
    }
    const drawn = entry.shots.filter(s => s.path)
    if (drawn.length) {
      entry.sheet = join('sheets', `${config.name}.jpg`)
      try {
        sheet(entry, drawn, join(to, entry.sheet))
      } catch (err) {
        delete entry.sheet
        entry.notes = [...entry.notes, `no contact sheet: ${String(err.message).slice(0, 200)}`]
      }
    }
    manifest.configurations.push(entry)
  }
}

const every = manifest.configurations.flatMap(c => c.shots.map(s => ({ ...s, config: c.name })))
const count = status => every.filter(s => s.status === status).length
manifest.totals = { expected: every.length, ok: count('ok'), failed: count('failed'), missing: count('missing') }

const weigh = dir => readdirSync(dir, { withFileTypes: true })
  .reduce((sum, item) => sum + (item.isDirectory() ? weigh(join(dir, item.name)) : statSync(join(dir, item.name)).size), 0)
if (weigh(to) > LIMIT_BYTES) {
  for (const shot of every.filter(s => s.path)) {
    magick('mogrify', ['-resize', '1000x1000>', '-quality', '62', join(to, shot.path)])
  }
}
manifest.totals.bytes = weigh(to)
writeFileSync(join(to, 'manifest.json'), JSON.stringify(manifest, null, 1))

const cell = value => String(value ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ')
const insetsOf = m => m && ['top', 'right', 'bottom', 'left'].map(side => Math.round(m.insets[side] * 10) / 10).join(' / ')
const lines = [
  '# Layout walk', '',
  `${manifest.totals.expected} photos expected, ${manifest.totals.ok} ok, ${manifest.totals.failed} failed their check, ${manifest.totals.missing} missing.`, '',
  '| configuration | device | window (pt or dp) | insets top / right / bottom / left | scale | font | ok | failed | missing |',
  '|---|---|---|---|---|---|---|---|---|',
  ...manifest.configurations.map(c => {
    const of = status => c.shots.filter(s => s.status === status).length
    const m = c.metrics
    const window = m && `${Math.round(m.window.width * 10) / 10} x ${Math.round(m.window.height * 10) / 10}${m.isPad ? ' (native iPad)' : ''}`
    return `| ${[c.name, [c.device, c.runtime, c.app].filter(Boolean).join(', '), window, insetsOf(m), m?.scale, m?.fontScale, of('ok'), of('failed'), of('missing')].map(cell).join(' | ')} |`
  }), '',
  '## Not right', '',
  ...manifest.configurations.flatMap(c => (c.notes ?? []).map(note => `- ${c.name}: ${cell(note).slice(0, 400)}`)),
  ...every.filter(s => s.status !== 'ok').map(s => `- ${s.config} / ${s.name}: ${s.status}, ${cell(s.notes.join('; ')).slice(0, 400)}`), '',
  '## Left out on purpose', '',
  ...leftOut.map(l => `- ${l.name}: ${l.why}.`), '',
]
writeFileSync(join(to, 'manifest.md'), lines.join('\n'))
console.log(JSON.stringify(manifest.totals))
