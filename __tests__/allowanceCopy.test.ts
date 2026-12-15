import fs from 'fs'
import path from 'path'

// No charges text promises a period, since an allowance has none and the whole limit can go at once
// (I3). No text says nothing more can arrive after a cancel, since a charge under way can still finish
// (I12).

const LOCALES_DIR = path.join(__dirname, '..', 'src', 'i18n', 'locales')
const codes = fs
  .readdirSync(LOCALES_DIR)
  .filter(f => f.endsWith('.json'))
  .map(f => f.replace(/\.json$/, ''))

type Tree = { [key: string]: string | Tree }
const load = (code: string): Tree => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${code}.json`), 'utf8'))

function values(tree: Tree, prefix: string): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}.${key}`, value] as [string, string]] : values(value, `${prefix}.${key}`),
  )
}

// Words that name a recurring period, per language. A locale not yet translated carries the en-US text,
// so the English list applies to every locale.
const EN = ['per month', 'monthly', 'a month', 'per week', 'weekly', 'a week', 'per year', 'yearly', 'annually', 'per day', 'daily', 'every month', 'every week', 'every year', 'recurring', 'renews']
const PERIOD: Record<string, string[]> = {
  pt: ['por mês', 'mensal', 'mensalmente', 'por semana', 'semanal', 'semanalmente', 'por ano', 'anual', 'anualmente', 'por dia', 'diário', 'diariamente', 'todo mês', 'toda semana', 'todo ano', 'recorrente', 'renova'],
  es: ['por mes', 'mensual', 'por semana', 'semanal', 'por año', 'anual', 'por día', 'diario', 'cada mes', 'cada semana', 'recurrente'],
  fr: ['par mois', 'mensuel', 'mensuelle', 'par semaine', 'hebdomadaire', 'par an', 'annuel', 'annuelle', 'par jour', 'quotidien', 'chaque mois', 'récurrent'],
  de: ['pro monat', 'monatlich', 'pro woche', 'wöchentlich', 'pro jahr', 'jährlich', 'pro tag', 'täglich', 'jeden monat', 'wiederkehrend'],
  it: ['al mese', 'mensile', 'a settimana', 'settimanale', "all'anno", 'annuale', 'al giorno', 'giornaliero', 'ogni mese', 'ricorrente'],
  pl: ['miesięcznie', 'na miesiąc', 'tygodniowo', 'na tydzień', 'rocznie', 'na rok', 'dziennie', 'co miesiąc', 'cykliczn'],
  ru: ['в месяц', 'ежемесячно', 'в неделю', 'еженедельно', 'в год', 'ежегодно', 'в день', 'ежедневно', 'каждый месяц'],
  tr: ['aylık', 'ayda bir', 'haftalık', 'yıllık', 'günlük', 'her ay', 'her hafta', 'her yıl'],
  id: ['per bulan', 'bulanan', 'per minggu', 'mingguan', 'per tahun', 'tahunan', 'per hari', 'harian', 'setiap bulan'],
  vi: ['mỗi tháng', 'hàng tháng', 'mỗi tuần', 'hàng tuần', 'mỗi năm', 'hàng năm', 'mỗi ngày', 'hàng ngày'],
  ja: ['毎月', '月額', '月ごと', '毎週', '週ごと', '毎年', '年額', '毎日'],
  ko: ['매월', '월별', '매주', '주별', '매년', '연간', '매일'],
  zh: ['每月', '按月', '每周', '每週', '每年', '按年', '每天', '每日'],
  ar: ['شهري', 'شهريا', 'كل شهر', 'أسبوعي', 'كل أسبوع', 'سنوي', 'كل سنة', 'يومي'],
  he: ['חודשי', 'בכל חודש', 'לחודש', 'שבועי', 'לשבוע', 'שנתי', 'לשנה', 'יומי'],
  hi: ['मासिक', 'हर महीने', 'प्रति माह', 'साप्ताहिक', 'हर हफ्ते', 'वार्षिक', 'हर साल', 'दैनिक'],
  ur: ['ماہانہ', 'ہر مہینے', 'ہفتہ وار', 'سالانہ', 'ہر سال', 'روزانہ'],
  th: ['ต่อเดือน', 'รายเดือน', 'ทุกเดือน', 'ต่อสัปดาห์', 'รายสัปดาห์', 'ต่อปี', 'รายปี', 'รายวัน'],
}

const language = (code: string) => code.split('-')[0]

// Whole words only, letters on either side ending the match, so "anual" does not hit "manual".
// Scripts without spaces between words (ja, zh, th) match as substrings.
function hits(text: string, words: readonly string[], spaced: boolean): string[] {
  const lower = text.toLocaleLowerCase()
  return words.filter(word => {
    const w = word.toLocaleLowerCase()
    if (!spaced) {
      return lower.includes(w)
    }
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![\\p{L}\\p{M}])${escaped}(?![\\p{L}\\p{M}])`, 'u').test(lower)
  })
}

const UNSPACED = new Set(['ja', 'zh', 'th'])

describe('allowance copy names no period (I3)', () => {
  it('covers all 24 locales, each with allowance texts', () => {
    expect(codes).toHaveLength(24)
    for (const code of codes) {
      expect(values((load(code).allowance as Tree) ?? {}, 'allowance').length).toBeGreaterThan(40)
    }
  })

  it.each(codes)('%s has no period word in any allowance text', code => {
    const lang = language(code)
    const words = [...EN, ...(PERIOD[lang] ?? [])]
    const found = values(load(code).allowance as Tree, 'allowance').flatMap(([key, text]) =>
      hits(text, words, !UNSPACED.has(lang)).map(word => `${key}: ${word}`),
    )
    expect(found).toEqual([])
  })

  it('the matcher finds a period word and leaves a word that only contains one', () => {
    expect(hits('Charged monthly', EN, true)).toEqual(['monthly'])
    expect(hits('Cobrado por mês', PERIOD.pt, true)).toEqual(['por mês'])
    expect(hits('O manual da carteira', PERIOD.pt, true)).toEqual([])
    expect(hits('毎月の支払い', PERIOD.ja, false)).toEqual(['毎月'])
  })
})

describe('cancel copy keeps a charge under way possible (I12)', () => {
  const pt = load('pt-BR').allowance as Tree
  const en = load('en-US').allowance as Tree
  const cancel = (tree: Tree) => tree.cancel as Record<string, string>

  it('cancel.done speaks of a new charge, never of nothing more arriving', () => {
    expect(cancel(pt).done).toMatch(/cobrança nova/)
    expect(cancel(en).done).toMatch(/new charge/)
    for (const text of [cancel(pt).done, cancel(en).done]) {
      expect(text).not.toMatch(/nenhuma cobrança mais|nada mais|nothing more|no more charges|no charge can/i)
    }
  })

  it('cancel.body says a charge already under way can still finish', () => {
    expect(cancel(pt).body).toMatch(/em andamento ainda pode terminar/)
    expect(cancel(en).body).toMatch(/already under way can still finish/)
  })
})
