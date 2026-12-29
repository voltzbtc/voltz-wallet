// Jest's side of the aliases in aliases.js: the app's files get the walk's stand-ins, and the stand-ins
// get the module they stand for, which under Jest is the repository's own mock. Jest applies a root mock
// by its package name before it asks a resolver, so jest.config.js keeps __mocks__ out of its map and the
// mocks are resolved here instead.
const fs = require('fs')
const path = require('path')
const { aliasFor } = require('../aliases')

const ROOT = path.resolve(__dirname, '../..')
const MOCKS = path.join(ROOT, '__mocks__')
const SDK = '@breeztech/breez-sdk-spark-react-native'
const mockOf = name => name === SDK ? path.join(__dirname, 'binding.js') : [`${name}.ts`, `${name}.tsx`, `${name}.js`].map(f => path.join(MOCKS, f)).find(f => fs.existsSync(f))

module.exports = (request, options) => {
  // Jest names the importing folder and not the file. App.tsx is the only importer in the root.
  const origin = options.basedir === ROOT ? path.join(ROOT, 'App.tsx') : path.join(options.basedir, 'any')
  return aliasFor(origin, request) ?? (request.startsWith('.') ? undefined : mockOf(request)) ?? options.defaultResolver(request, options)
}
