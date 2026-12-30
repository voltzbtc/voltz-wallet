// The walk's own files. The app's house rules on Text and inline styles hold for the app's screens, and
// what is drawn here is a diagnostic page.
module.exports = {
  globals: { BigInt: 'readonly', Response: 'readonly', globalThis: 'writable' },
  rules: { 'no-restricted-imports': 'off', 'react-native/no-inline-styles': 'off' },
}
