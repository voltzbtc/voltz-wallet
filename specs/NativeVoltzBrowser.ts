import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the page a partner hosts, opened in a Custom Tab on Android, whose one reader is
// src/wallet/browserTab.ts. A Custom Tab draws the browser over the app, with the browser's own address
// bar and cookies, and Android's back closes it onto the app. Nothing on the page reaches the app.
//
// Rejects with E_NOT_HTTPS for any other scheme, E_NO_ACTIVITY with nothing in front to open over, and
// E_NO_BROWSER when no app opens web pages. Resolves once the browser is started.
export interface Spec extends TurboModule {
  openTab(url: string): Promise<void>
}

// `get`, not `getEnforcing`: iOS has no Buy and no such module, and a binary built before it opens the
// page in the browser instead.
export default TurboModuleRegistry.get<Spec>('NativeVoltzBrowser')
