// Draws every screen of the walk under Jest, so a wrong word in screens.json or a call the stand-in does
// not answer is found before a runner spends an hour on it.
//
//   npx jest --config layout-walk/check/jest.config.js
const path = require('path')
const base = require('../../jest.config.js')

const root = path.resolve(__dirname, '../..')

module.exports = {
  ...base,
  rootDir: root,
  roots: ['<rootDir>/src', '<rootDir>/specs', '<rootDir>/layout-walk'],
  resolver: path.join(__dirname, 'resolver.js'),
  // The real binding (binding.js) and the runtime it is built on ship untransformed.
  transformIgnorePatterns: base.transformIgnorePatterns.map(p => p.replace('(?:jest-)?', '(?:jest-)?(@breeztech|uniffi-bindgen-react-native)/|(?:jest-)?')),
  testMatch: ['<rootDir>/layout-walk/check/*.test.js'],
  testTimeout: 60000,
}
