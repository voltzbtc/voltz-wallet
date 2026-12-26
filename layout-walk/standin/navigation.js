// React Navigation as it is, keeping the app's own container ref where the walk can navigate by name.
import { useNavigationContainerRef as useRealRef } from '@react-navigation/native'
import { walk } from './walk'

export * from '@react-navigation/native'

export function useNavigationContainerRef() {
  const ref = useRealRef()
  walk.nav = ref
  return ref
}
