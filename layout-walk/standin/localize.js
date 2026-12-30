// The phone speaks the screen's language, so a date is written as someone who reads that language has it.
import * as real from 'react-native-localize'
import { walk } from './walk'

export * from 'react-native-localize'

// The tag, and whether the clock runs to 24.
const PHONES = {
  'pt-BR': ['pt-BR', true],
  de: ['de-DE', true],
  tr: ['tr-TR', true],
  ar: ['ar-EG', false],
  ur: ['ur-PK', false],
  he: ['he-IL', true],
  zh: ['zh-CN', true],
  ja: ['ja-JP', true],
  'en-US': ['en-US', false],
}
const phone = () => PHONES[walk.screen?.lang]

export const getLocales = () => {
  const [languageTag] = phone() ?? []
  if (!languageTag) {
    return real.getLocales()
  }
  const [languageCode, countryCode] = languageTag.split('-')
  return [{ languageTag, languageCode, countryCode, isRTL: ['ar', 'he', 'ur'].includes(languageCode) }]
}
export const uses24HourClock = () => phone()?.[1] ?? real.uses24HourClock()
