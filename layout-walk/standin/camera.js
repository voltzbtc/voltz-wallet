// A simulator has no camera, and there the app says so in place of its square and its line. The picture is a plain
// grey here on both systems, and all that is drawn over it is the app's.
import React from 'react'
import { View } from 'react-native'

export * from 'react-native-vision-camera'

const BACK = { id: 'walk-camera' }

export const Camera = ({ style }) => <View style={[style, { backgroundColor: '#5a5a5a' }]} />
export const useCameraDevice = () => BACK
export const useCameraPermission = () => ({ hasPermission: true, requestPermission: async () => true })
