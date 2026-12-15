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

// The keys F4's screens read. Each locale carries every one, and the ones outside `allowance` are held to
// the same period words.
const F4_KEYS = [
  ...['title', 'who', 'whoHint', 'paste', 'scan', 'perSame', 'change', 'days30', 'days90', 'year1', 'untilDate', 'review'].map(
    k => `allowance.form.${k}`,
  ),
  ...['notSpark', 'invoice', 'own', 'voltz', 'invalid', 'zero', 'decimals', 'perAboveTotal', 'tooLarge'].map(k => `allowance.form.err.${k}`),
  ...[
    'title', 'from', 'noInterval', 'noIntervalOne', 'topUp', 'topUpNote', 'noDollars', 'convert', 'authorize', 'authorizing',
    'done', 'doneBody', 'doneNoBalance', 'doneTopUpFailed', 'doneTopUpUnknown', 'checking', 'unconfirmed', 'alreadyActive', 'seeIt', 'quota',
    'exitHeld', 'notNoted', 'refused',
  ].map(k => `allowance.review.${k}`),
  ...[
    'addTitle', 'addNote', 'backTitle', 'backNote', 'available', 'all', 'add', 'back', 'moving', 'addedDone', 'backDone',
    'pending', 'unknown', 'refused', 'exitHeld',
  ].map(k => `allowance.move.${k}`),
  'scan.hint',
  'scan.notSpark',
  'street.promptAllowance',
  'street.notAuthorizedFace',
  'street.notAuthorizedFingerprint',
  'street.notAuthorizedBiometric',
]

function at(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree
  for (const part of key.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined
  }
  return typeof node === 'string' ? node : undefined
}

describe("F4's keys", () => {
  it.each(codes)('%s carries every key of the new screens, with no period word', code => {
    const tree = load(code)
    const lang = language(code)
    const words = [...EN, ...(PERIOD[lang] ?? [])]
    const missing = F4_KEYS.filter(key => !at(tree, key))
    expect(missing).toEqual([])
    const found = F4_KEYS.flatMap(key => hits(at(tree, key) ?? '', words, !UNSPACED.has(lang)).map(w => `${key}: ${w}`))
    expect(found).toEqual([])
  })

  it('the review says in every language that the total can go at any time (I3)', () => {
    for (const code of codes) {
      const tree = load(code)
      for (const key of ['allowance.review.noInterval', 'allowance.review.noIntervalOne']) {
        expect(at(tree, key)).toContain('{{total}}')
        expect(at(tree, key)).toContain('{{name}}')
      }
    }
    expect(at(load('pt-BR'), 'allowance.review.noInterval')).toMatch(/a qualquer momento/)
    expect(at(load('en-US'), 'allowance.review.noIntervalOne')).toMatch(/at any time, even in a single charge/)
  })

  // The done line for a balance not proven to cover the total never says the payee can charge now (I4).
  it('doneNoBalance names the payee and the total in every language, and never says the payee can charge now', () => {
    for (const code of codes) {
      const tree = load(code)
      const text = at(tree, 'allowance.review.doneNoBalance') ?? ''
      expect(text).toContain('{{name}}')
      expect(text).toContain('{{total}}')
      expect(text).not.toBe(at(tree, 'allowance.review.doneBody'))
    }
    expect(at(load('pt-BR'), 'allowance.review.doneNoBalance')).toBe(
      '{{name}} pode cobrar até {{total}} no total, e cada cobrança só passa quando o saldo para cobranças cobrir o valor dela.',
    )
    expect(at(load('en-US'), 'allowance.review.doneNoBalance')).toBe(
      '{{name}} can charge up to {{total}} in total, and each charge goes through only when your balance for charges covers it.',
    )
    for (const code of ['pt-BR', 'pt-PT', 'en-US', 'en-GB']) {
      expect(at(load(code), 'allowance.review.doneNoBalance')).not.toMatch(/já pode|can now/)
    }
  })

  it('pt-BR and en-US say the plan\'s words, and en-GB spells authorise its own way', () => {
    expect(at(load('pt-BR'), 'allowance.move.refused')).toBe('Não foi movido. Nada saiu.')
    expect(at(load('pt-BR'), 'scan.notSpark')).toBe('Esse código não é um endereço Spark.')
    expect(at(load('en-US'), 'allowance.move.unknown')).toBe(
      "Couldn't confirm whether the dollars moved. Check both balances before trying again.",
    )
    expect(at(load('en-US'), 'street.promptAllowance')).toBe("Confirm it's you to authorize above your limit")
    expect(at(load('en-GB'), 'street.promptAllowance')).toBe("Confirm it's you to authorise above your limit")
    expect(at(load('en-GB'), 'allowance.review.authorize')).toBe('Authorise')
  })
})

// The keys the charge screen reads (T9). Each locale carries every one with no period word, a lapsed
// charge never says it was not charged (I24), and a payer whose balance did not cover a charge is never
// said to have none (I18), since a private wallet gets the same refusal.
const CHARGE_KEYS = [
  'title', 'amount', 'max', 'button', 'confirm', 'preparing', 'charging', 'received', 'checking', 'lapsed', 'notCharged',
  'couldNotCover', 'overPer', 'overTotal', 'invalid', 'recipient', 'notSaved', 'offline', 'exitHeld', 'notEnabled',
  'prepareFailed', 'done',
].map(k => `allowance.charge.${k}`)

const NOT_CHARGED = /não cobrado|nada foi cobrado|not charged|nothing was charged/i
const NO_FUNDS = /sem saldo|saldo insuficiente|insufficient|no balance|no funds/i

describe("the charge screen's keys (T9)", () => {
  it.each(codes)('%s carries every key of the charge screen, with no period word', code => {
    const tree = load(code)
    const lang = language(code)
    const words = [...EN, ...(PERIOD[lang] ?? [])]
    expect(CHARGE_KEYS.filter(key => !at(tree, key))).toEqual([])
    const found = CHARGE_KEYS.flatMap(key => hits(at(tree, key) ?? '', words, !UNSPACED.has(lang)).map(w => `${key}: ${w}`))
    expect(found).toEqual([])
  })

  it.each(codes)('%s never says a lapsed charge was not charged (I24)', code => {
    const tree = load(code)
    for (const key of ['allowance.charge.lapsed', 'allowance.received.lapsed']) {
      expect(at(tree, key)).toBeDefined()
      expect(at(tree, key)).not.toMatch(NOT_CHARGED)
    }
  })

  it.each(codes)('%s never says the payer has no balance (I18)', code => {
    expect(at(load(code), 'allowance.charge.couldNotCover')).not.toMatch(NO_FUNDS)
  })

  it('the words that a charge may still land never say nothing was charged', () => {
    for (const code of codes) {
      expect(at(load(code), 'allowance.charge.checking')).not.toMatch(NOT_CHARGED)
    }
  })

  it("pt-BR and en-US say the plan's words, and en-GB spells authorise its own way", () => {
    expect(at(load('pt-BR'), 'allowance.charge.couldNotCover')).toBe(
      'O saldo do outro lado não cobriu esta cobrança. Nada foi cobrado.',
    )
    expect(at(load('pt-BR'), 'allowance.charge.notEnabled')).toBe(
      'As cobranças autorizadas não estão disponíveis na rede agora. Nada foi cobrado.',
    )
    expect(at(load('pt-BR'), 'allowance.charge.prepareFailed')).toBe('Não deu para preparar a cobrança. Nada foi cobrado.')
    expect(at(load('en-US'), 'allowance.charge.checking')).toBe(
      "Checking. The charge isn't confirmed yet. The app checks on its own.",
    )
    expect(at(load('en-US'), 'allowance.charge.invalid')).toBe('This authorization is no longer valid.')
    expect(at(load('en-GB'), 'allowance.charge.invalid')).toBe('This authorisation is no longer valid.')
    expect(at(load('en-GB'), 'allowance.charge.notEnabled')).toMatch(/^Authorised charges/)
  })

  it('the matchers find the words they hold the copy to', () => {
    expect('Não cobrado. A rede não aceitou.').toMatch(NOT_CHARGED)
    expect('Nothing was charged.').toMatch(NOT_CHARGED)
    expect('O outro lado está sem saldo.').toMatch(NO_FUNDS)
    expect('Insufficient funds.').toMatch(NO_FUNDS)
  })
})

// F3 to F5 put the en-US text in the languages outside en-*, so every key reads in English until F6. A
// value that still matches en-US is that provisional copy, unless the word is the same in the language,
// which the locale names here.
const SAME_IN_LANGUAGE: Record<string, readonly string[]> = {
  de: ['allowance.detail.status'],
}

const OUTSIDE_ALLOWANCE = [
  'scan.hint',
  'scan.notSpark',
  'street.promptAllowance',
  'street.notAuthorizedFace',
  'street.notAuthorizedFingerprint',
  'street.notAuthorizedBiometric',
]

describe('every language carries its own charges text (F6)', () => {
  const en = load('en-US')
  const keys = [...values(en.allowance as Tree, 'allowance').map(([key]) => key), ...OUTSIDE_ALLOWANCE]

  it.each(codes.filter(code => language(code) !== 'en'))('%s has no charges text left in English', code => {
    const tree = load(code)
    const same = keys.filter(key => at(tree, key) === at(en, key) && !(SAME_IN_LANGUAGE[code] ?? []).includes(key))
    expect(same).toEqual([])
  })

  it('a word kept as in English is a key the screens read', () => {
    for (const listed of Object.values(SAME_IN_LANGUAGE)) {
      expect(listed.filter(key => !keys.includes(key))).toEqual([])
    }
  })
})

// A charge is never named as a direct debit, the regulated pull from a bank account (I-vocab). The list
// is matched as fragments, so one stem covers every inflection ("prélev" covers prélever and prélevé).
const DIRECT_DEBIT: Record<string, string[]> = {
  en: ['direct debit'],
  pt: ['débito automático', 'débito direto', 'débito em conta'],
  es: ['domiciliación', 'domiciliado', 'débito automático', 'débito directo', 'cargo automático'],
  fr: ['prélèv', 'prélev'],
  it: ['addebito diretto', 'addebiti diretti', 'domiciliazione', 'addebito automatico', 'addebiti automatici'],
  de: ['lastschrift', 'einzugsermächtigung', 'bankeinzug'],
  pl: ['polecenie zapłaty', 'polecenia zapłaty'],
  ru: ['прямое дебетование', 'безакцептное списание', 'автоплатёж', 'автоплатеж'],
  tr: ['otomatik ödeme talimatı', 'doğrudan borçlandırma'],
  ja: ['口座振替', '自動引き落とし', '自動引落'],
  ko: ['자동이체', '자동 이체'],
  zh: ['直接扣款', '委托扣款', '委託扣款', '代扣', '自动扣款', '自動扣款'],
  he: ['הוראת קבע', 'חיוב ישיר'],
  ar: ['خصم مباشر', 'الخصم المباشر'],
  hi: ['ऑटो डेबिट', 'डायरेक्ट डेबिट', 'स्वतः डेबिट'],
  ur: ['ڈائریکٹ ڈیبٹ', 'آٹو ڈیبٹ'],
  id: ['debit langsung', 'autodebet', 'auto debit', 'autodebit'],
  th: ['หักบัญชีอัตโนมัติ', 'หักบัญชีเงินฝาก'],
  vi: ['ghi nợ trực tiếp', 'trích nợ tự động'],
}

describe('no charges text names a direct debit (I-vocab)', () => {
  const en = load('en-US')
  const keys = [...values(en.allowance as Tree, 'allowance').map(([key]) => key), ...OUTSIDE_ALLOWANCE]

  it('every language has its list', () => {
    expect(codes.map(language).filter(lang => !DIRECT_DEBIT[lang])).toEqual([])
  })

  it.each(codes)('%s names no charge a direct debit', code => {
    const tree = load(code)
    const words = DIRECT_DEBIT[language(code)] ?? []
    const found = keys.flatMap(key => {
      const text = (at(tree, key) ?? '').toLocaleLowerCase()
      return words.filter(word => text.includes(word)).map(word => `${key}: ${word}`)
    })
    expect(found).toEqual([])
  })
})
