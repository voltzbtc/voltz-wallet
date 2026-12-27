import type ReactTestRenderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'

type Json = ReactTestRenderer.ReactTestRendererJSON


function props(node: Json): string {
  const { style, ...rest } = node.props
  const shown = { ...rest, ...(StyleSheet.flatten(style) as object | undefined) } as Record<string, unknown>
  return Object.keys(shown)
    .filter(key => shown[key] !== undefined)
    .sort()
    .map(key => `${key}=${typeof shown[key] === 'function' ? 'on' : JSON.stringify(shown[key])}`)
    .join(' ')
}

// The views a render hands the native side, one to a line with what is set on each. A style is flattened,
// since the native side gets it so, and a handler says only that it is there. A prop set to false or null is
// written out, since a native default is not always the same as either.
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
