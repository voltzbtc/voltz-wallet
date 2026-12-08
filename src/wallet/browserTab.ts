import { Linking, Platform } from 'react-native'
import NativeVoltzBrowser from '../../specs/NativeVoltzBrowser'

// The one reader of specs/NativeVoltzBrowser.ts. A partner's page opens in a Custom Tab on Android,
// over the app, with the browser's own bar, and Android's back closes it onto the app. Without the
// module (iOS, or a binary built before it) the page opens in the browser. Only https is opened.
export async function openInTab(url: string): Promise<void> {
  if (!url.startsWith('https://')) {
    throw new Error('only an https page opens in a tab')
  }
  if (Platform.OS === 'android' && NativeVoltzBrowser) {
    await NativeVoltzBrowser.openTab(url)
    return
  }
  await Linking.openURL(url)
}
