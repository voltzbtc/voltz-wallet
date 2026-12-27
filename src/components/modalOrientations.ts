import type { ModalProps } from 'react-native'

// For every Modal. Without it iOS holds a Modal to portrait on an iPhone, and a sheet opened in a window
// that may rotate turns the window back. The app's own list in Info.plist still has the last word.
export const MODAL_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
]
