// The app's own Metro configuration with a few modules answered by the walk's stand-ins (aliases.js).
const base = require('../metro.config.js')
const { aliasFor } = require('./aliases')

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
