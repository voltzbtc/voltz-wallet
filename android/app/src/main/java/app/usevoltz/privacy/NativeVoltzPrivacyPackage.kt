package app.usevoltz.privacy

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class NativeVoltzPrivacyPackage : BaseReactPackage() {

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == NativeVoltzPrivacyModule.NAME) NativeVoltzPrivacyModule(reactContext) else null

  // Registered in one call, so a build without the view that guards a secret, or without the watch over
  // the Modal windows, has no view that opens the window either.
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<in Nothing, in Nothing>> {
    reactContext.addExtraWindowEventListener(SecureWindow.modalWindows)
    return listOf(SecretViewManager(), OrdinaryViewManager())
  }

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
      NativeVoltzPrivacyModule.NAME to
        ReactModuleInfo(
          name = NativeVoltzPrivacyModule.NAME,
          className = NativeVoltzPrivacyModule.NAME,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = true,
        ),
    )
  }
}
