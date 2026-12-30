// Which modules the walk answers itself, for Metro (metro.config.js) and for the Jest check
// (check/resolver.js). Each alias holds for the app's files and never inside layout-walk, so a stand-in
// reaches the module it stands for.
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'App.tsx')
const SRC = path.join(ROOT, 'src') + path.sep
const standin = file => path.join(__dirname, 'standin', file)

const PACKAGES = {
  '@breeztech/breez-sdk-spark-react-native': standin('sdk.js'),
  'react-native-keychain': standin('keychain.js'),
  '@react-navigation/native': standin('navigation.js'),
  '@react-native-clipboard/clipboard': standin('clipboard.js'),
  'react-native-localize': standin('localize.js'),
  'react-native-vision-camera': standin('camera.js'),
}
// Named by the file each import resolves to, whichever relative path wrote it.
const FILES = {
  [path.join(ROOT, 'src/components/SecretScreen')]: standin('SecretScreen.js'),
  [path.join(ROOT, 'src/wallet/ageSignal')]: standin('ageSignal.js'),
  [path.join(ROOT, 'src/wallet/allowance')]: standin('allowance.js'),
  [path.join(ROOT, 'src/wallet/receiptOut')]: standin('receiptOut.js'),
  [path.join(ROOT, 'src/wallet/lnaddress')]: standin('lnaddress.js'),
}
// The lock and the splash are replaced only where App.tsx draws them, so the PIN pads inside the app stay.
const IN_APP = {
  './src/screens/PinScreen': standin('PinScreen.js'),
  './src/screens/SplashScreen': standin('SplashScreen.js'),
}

function aliasFor(origin, name) {
  if (origin !== APP && !origin.startsWith(SRC)) {
    return undefined
  }
  if (origin === APP && IN_APP[name]) {
    return IN_APP[name]
  }
  return PACKAGES[name] ?? (name.startsWith('.') ? FILES[path.resolve(path.dirname(origin), name)] : undefined)
}

module.exports = { aliasFor }
