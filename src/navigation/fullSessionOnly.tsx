import React, { useEffect } from 'react'
import { useNavigation } from '@react-navigation/native'
import { useSession } from '../hooks/useSession'

// A route only the full session may open: adding a wallet, the decoy PIN's settings, biometric unlock.
// In the decoy session it draws nothing and goes back, for a link or a navigation state that reaches it
// anyway, so the screen behind it never mounts and reads nothing.
export function FullSessionOnly({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  const navigation = useNavigation()
  const full = useSession().kind === 'full'
  useEffect(() => {
    if (!full && navigation.canGoBack()) {
      navigation.goBack()
    }
  }, [full, navigation])
  return full ? <>{children}</> : null
}

export function fullSessionOnly<P extends object>(Screen: React.ComponentType<P>): React.ComponentType<P> {
  function Guarded(props: P): React.JSX.Element {
    return (
      <FullSessionOnly>
        <Screen {...props} />
      </FullSessionOnly>
    )
  }
  Guarded.displayName = `FullSessionOnly(${Screen.displayName ?? Screen.name})`
  return Guarded
}
