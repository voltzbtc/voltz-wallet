// The clipboard as another app left it. Paste reads what the screen's entry names, by the app's own button and
// path. iOS asks before it hands over what another app copied, and Android has no way to fill it from outside.
import Clipboard from '@react-native-clipboard/clipboard'
import { PASTES } from './receipts'
import { walk } from './walk'

export * from '@react-native-clipboard/clipboard'

export default { ...Clipboard, getString: async () => PASTES[walk.screen?.paste] ?? '' }
