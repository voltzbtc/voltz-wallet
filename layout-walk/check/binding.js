// The SDK as the stand-in meets it under Jest: the real binding's enums and classes, which hold no native
// code, and the repository's mock for the functions that would call into it. The mock alone lacks variants
// the stand-in builds, so a screen could fail here and work on a device.
const real = require('../../node_modules/@breeztech/breez-sdk-spark-react-native/lib/commonjs/generated/breez_sdk_spark.js')
const mock = require('../../__mocks__/@breeztech/breez-sdk-spark-react-native.ts')

const functions = Object.entries(mock).filter(([name, value]) => /^[a-z]/.test(name) && typeof value === 'function')

module.exports = { ...mock, ...real, ...Object.fromEntries(functions) }
