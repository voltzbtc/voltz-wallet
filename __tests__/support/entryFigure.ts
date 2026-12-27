import { Text } from 'react-native'
import type ReactTestRenderer from 'react-test-renderer'
import { EntryFigure } from '../../src/components/EntryFigure'

type Instance = ReactTestRenderer.ReactTestInstance

const read = (node: Instance): string =>
  node.children.map(child => (typeof child === 'string' ? child : read(child))).join('')

// The amounts drawn by EntryFigure as they read, the currency or the unit in with the digits. A search for
// one text finds the runs apart.
export function entryFigures(root: Instance): string[] {
  return root.findAllByType(EntryFigure).map(figure => read(figure.findAllByType(Text)[0]!))
}
