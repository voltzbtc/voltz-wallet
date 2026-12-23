const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const defaultConfig = getDefaultConfig(__dirname);
const { assetExts, sourceExts } = defaultConfig.resolver;

// react-native-qrcode-svg imports its LogoSVG on every platform, and the native file of LogoSVG brings
// react-native-svg/css into the bundle, with css-select and domutils behind it. It draws only a logo
// given as `logoSVG`, a prop no screen passes, so that one import resolves to an empty module and the
// CSS code never ships. scripts/audit-gate.mjs clears two domutils advisories on that absence, and
// __tests__/metroConfig.test.tsx fails when another path to the same code appears.
const IN_QR_PACKAGE = /[\\/]node_modules[\\/]react-native-qrcode-svg[\\/]/;

function resolveRequest(context, moduleName, platform) {
  if (moduleName === './LogoSVG' && IN_QR_PACKAGE.test(context.originModulePath)) {
    return { type: 'empty' };
  }
  return context.resolveRequest(context, moduleName, platform);
}

// Moving svg out of assetExts and into sourceExts lets react-native-svg-transformer compile each
// file to a React component. The flags, the token icons and the wordmark are all imported that way.
const config = {
  transformer: {
    babelTransformerPath: require.resolve('react-native-svg-transformer/react-native'),
  },
  resolver: {
    assetExts: assetExts.filter(ext => ext !== 'svg'),
    sourceExts: [...sourceExts, 'svg'],
    resolveRequest,
  },
};

module.exports = mergeConfig(defaultConfig, config);
