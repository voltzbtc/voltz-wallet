import { formatSats } from './amount'
import { localizeAmount } from './fiat'

/**
 * An amount as it is typed on the app's amount keypad, one key at a time. It knows neither the unit nor
 * a limit: each caller says how many digits its unit takes, and refuses a figure by its own rules.
 */

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'decimal' | 'del'

export type EntryRules = {
  /** Digits taken after the decimal mark. 0 takes no mark at all, and Infinity counts none. */
  places: number
  /** Digits taken before the mark, any number when unset. */
  wholeDigits?: number
}

/**
 * The entry after one key, kept as digits with at most one '.', never localized, so it parses as it
 * reads. '' is nothing typed. A key that would break the rules leaves the entry as it was: a second
 * mark, a mark where no place is taken, a digit past the places or past the whole digits. A lone zero
 * gives way to the digit after it. Delete always takes the last character, whatever the rules, since an
 * entry that was converted or opened with can hold more than they take.
 */
export function pressAmountKey(entry: string, key: KeypadKey, { places, wholeDigits = Infinity }: EntryRules): string {
  if (key === 'del') {
    return entry.slice(0, -1)
  }
  const mark = entry.indexOf('.')
  if (key === 'decimal') {
    if (places === 0 || mark >= 0) {
      return entry
    }
    return entry === '' ? '0.' : `${entry}.`
  }
  if (mark >= 0) {
    return entry.length - mark - 1 < places ? entry + key : entry
  }
  if (entry === '0') {
    return key
  }
  return entry.length < wholeDigits ? entry + key : entry
}

/**
 * The entry as it reads, in the app language's separators, except sats, which keep their own grouping in
 * every language. Nothing typed reads 0.
 */
export function entryText(entry: string, sats: boolean): string {
  if (entry.length === 0) {
    return '0'
  }
  if (sats) {
    return formatSats(Number(entry))
  }
  return localizeAmount(entry.startsWith('.') ? `0${entry}` : entry)
}

/** A figure with the places it does not need taken off, as an entry a conversion wrote is left. */
export function stripZeros(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}
