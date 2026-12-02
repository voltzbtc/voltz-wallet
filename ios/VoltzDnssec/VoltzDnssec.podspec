# native/dnssec, the BIP-353 record verifier, as the xcframework of dynamic frameworks that
# scripts/dnssec-artifacts.mjs installs here once its hash matches native/dnssec/artifacts.json. An
# image of its own keeps its Rust std and personality routine out of the app's, which already holds the
# Breez SDK's (native/dnssec/ios/build-xcframework.sh); the "[CP] Embed Pods Frameworks" phase embeds
# and signs it. The Podfile names this pod only when that xcframework exists, and the define below is
# what lets ios/VoltzWallet/Dnssec call into it.
Pod::Spec.new do |s|
  s.name = 'VoltzDnssec'
  s.version = '0.1.0'
  s.summary = 'Proves a BIP-353 payment record on the device with dnssec-prover.'
  s.homepage = 'https://usevoltz.app'
  s.license = { :type => 'PolyForm Strict 1.0.0', :file => '../../LICENSE' }
  s.author = 'Voltz'
  s.source = { :path => '.' }
  s.platforms = { :ios => '15.1' }
  s.vendored_frameworks = 'VoltzDnssec.xcframework'
  s.user_target_xcconfig = { 'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) VOLTZ_DNSSEC_LINKED=1' }
end
