// The app's own Metro configuration with a few modules answered by the walk's stand-ins. Each alias holds
// for the app's files and never inside layout-walk, so a stand-in reaches the module it stands for.
const path = require('path')
const base = require('../metro.config.js')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'App.tsx')
const SRC = path.join(ROOT, 'src') + path.sep
const standin = file => path.join(__dirname, 'standin', file)

const PACKAGES = {
  '@breeztech/breez-sdk-spark-react-native': standin('sdk.js'),
  'react-native-keychain': standin('keychain.js'),
  '@react-navigation/native': standin('navigation.js'),
}
// Named by the file each import resolves to, whichever relative path wrote it.
const FILES = {
  [path.join(ROOT, 'src/components/SecretScreen')]: standin('SecretScreen.js'),
  [path.join(ROOT, 'src/wallet/receiptOut')]: standin('receiptOut.js'),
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

module.exports = {
  ...base,
  resolver: {
    ...base.resolver,
    resolveRequest: (context, name, platform) => {
      const filePath = aliasFor(context.originModulePath, name)
      return filePath ? { type: 'sourceFile', filePath } : base.resolver.resolveRequest(context, name, platform)
    },
  },
}
