// The rows each Android version owes, and what each one shows. A row that is never reached is written as missing, so
// a gap is not read as a full set.

// `app` is the theme the app holds. A `follow` row holds "same as system", and what it draws follows the phone.
const row = (name, about, facts) => ({ name, about, ...facts })
const NO_WALLET = [
  row('buttons-phone-light-control', 'The system Settings app, which paints its own bar', { nav: 'buttons', phone: 'light', app: null }),
  row('buttons-splash-first', 'Cold start with the app light, the first frame with the app in front', { nav: 'buttons', phone: 'light', app: 'light', page: 'dark', splash: true }),
  row('buttons-splash-last', 'Cold start with the app light, the last frame before the page', { nav: 'buttons', phone: 'light', app: 'light', page: 'dark', splash: true }),
  row('buttons-phone-light-app-light', 'First page', { nav: 'buttons', phone: 'light', app: 'light' }),
  row('buttons-phone-light-app-dark', 'First page', { nav: 'buttons', phone: 'light', app: 'dark' }),
  row('buttons-follow-turned-dark', 'First page following the phone, the phone turned light to dark with the app open', { nav: 'buttons', phone: 'dark', app: 'dark', live: true }),
  row('buttons-follow-turned-light', 'The same page, the phone turned dark to light with the app open', { nav: 'buttons', phone: 'light', app: 'light', live: true }),
  row('buttons-phone-dark-control', 'The system Settings app, which paints its own bar', { nav: 'buttons', phone: 'dark', app: null }),
  row('buttons-phone-dark-app-light', 'First page', { nav: 'buttons', phone: 'dark', app: 'light' }),
]
const GESTURES = [
  row('gestures-phone-light-control', 'The system Settings app, which paints its own bar', { nav: 'gestures', phone: 'light', app: null }),
  row('gestures-phone-light-app-light', 'First page', { nav: 'gestures', phone: 'light', app: 'light' }),
]
// All of it with three buttons and the phone light, over one wallet made on this emulator.
const wallet = (name, about, app, more) => row(name, about, { nav: 'buttons', phone: 'light', app, wallet: true, ...more })
const WALLET = [
  wallet('appearance-dark', 'Appearance with Dark held since the launch', 'dark'),
  wallet('appearance-to-light', 'Light tapped under Appearance with the app open', 'light', { live: true }),
  wallet('appearance-to-dark', 'Dark tapped under Appearance right after', 'dark', { live: true }),
  wallet('appearance-to-light-again', 'Light tapped again', 'light', { live: true }),
  wallet('home-after-light', 'Home, reached by back after Light was tapped', 'light', { live: true }),
  wallet('lock-light', 'The PIN of a cold start in light', 'light'),
  wallet('home-light', 'Home after a cold start in light', 'light'),
  wallet('history-light', 'The History tab', 'light'),
  wallet('sheet-light', 'A bottom sheet, which is a window of its own', 'light', { sheet: true }),
  wallet('camera-light', 'The camera, dark in both themes', 'light', { page: 'dark' }),
  wallet('relock-light', 'The PIN asked again over Home after two minutes away', 'light'),
]

export const APIS = [29, 30, 33, 34, 35, 36]
export const plan = api => [
  ...NO_WALLET,
  ...([29, 34].includes(api) ? GESTURES : []),
  // 35 and 36 are the control that a change below them must not move.
  ...(api <= 34 ? WALLET : []),
].map(r => ({ api, ...r, name: `api${api}-${r.name}` }))
