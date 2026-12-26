// The walk's entry. The polyfills come first and in the app's own order (index.js), then the network is
// closed, then the stand-in root takes the app's place under the app's own name.
import 'react-native-get-random-values'
import { Buffer } from 'buffer'
import 'react-native-gesture-handler'
import './standin/network'
import { AppRegistry } from 'react-native'
import Root from './standin/Root'
import { name as appName } from '../app.json'

if (typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer
}

AppRegistry.registerComponent(appName, () => Root)
