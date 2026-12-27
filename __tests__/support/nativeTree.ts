import type ReactTestRenderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'

type Json = ReactTestRenderer.ReactTestRendererJSON

const kept = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== false && typeof value !== 'function'

function props(node: Json): string {
  const { style, ...rest } = node.props
  const shown = { ...rest, ...(StyleSheet.flatten(style) as object | undefined) } as Record<string, unknown>
  return Object.keys(shown)
    .filter(key => kept(shown[key]))
    .sort()
    .map(key => `${key}=${JSON.stringify(shown[key])}`)
    .join(' ')
}

// The views a render hands the native side, one to a line with what is set on each. A style is flattened,
// since the native side gets it so, and a handler is left out, since its identity says nothing.
export function nativeTree(tree: ReactTestRenderer.ReactTestRenderer): string {
  const lines: string[] = []
  const walk = (node: Json | string, depth: number): void => {
    const at = '  '.repeat(depth)
    if (typeof node === 'string') {
      lines.push(`${at}${JSON.stringify(node)}`)
      return
    }
    lines.push(`${at}${node.type} ${props(node)}`.trimEnd())
    node.children?.forEach(child => walk(child, depth + 1))
  }
  const root = tree.toJSON()
  ;(Array.isArray(root) ? root : [root]).forEach(node => node && walk(node, 0))
  return lines.join('\n')
}
