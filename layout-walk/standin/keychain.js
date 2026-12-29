// The walk's Keychain is a map in memory, so a launch starts from nothing, needs no entitlement and leaves
// nothing on the device. The constants are the real module's.
import * as real from 'react-native-keychain'

export * from 'react-native-keychain'

const entries = new Map()
const serviceOf = options => (typeof options === 'string' ? options : options?.service ?? 'default')

export const setGenericPassword = async (username, password, options) => {
  const service = serviceOf(options)
  entries.set(service, { username, password, service })
  return { service, storage: 'walk' }
}
export const getGenericPassword = async options => entries.get(serviceOf(options)) ?? false
export const hasGenericPassword = async options => entries.has(serviceOf(options))
export const resetGenericPassword = async options => {
  entries.delete(serviceOf(options))
  return true
}
export const getAllGenericPasswordServices = async () => [...entries.keys()]
export const getSupportedBiometryType = async () => null
export const isPasscodeAuthAvailable = async () => false

export default {
  ...real, setGenericPassword, getGenericPassword, hasGenericPassword, resetGenericPassword,
  getAllGenericPasswordServices, getSupportedBiometryType, isPasscodeAuthAvailable,
}
