import i18n from '../src/i18n'
import { favouriteTiles, reorderedFavourites, withoutFavourite } from '../src/wallet/favourites'

const contact = (id: string, name: string) => ({ id, name, address: `${id}@example.com` })

describe('favouriteTiles', () => {
  test('follows the kept order and skips an id no contact answers for', () => {
    const tiles = favouriteTiles([contact('a', 'Ana'), contact('b', 'Bia'), contact('c', 'Caio')], ['c', 'gone', 'a'])
    expect(tiles.map(tile => tile.id)).toEqual(['c', 'a'])
    expect(tiles[0]).toEqual({ id: 'c', name: 'Caio', address: 'c@example.com', label: 'Caio' })
  })

  test('a contact the SDK lists twice, or an id kept twice, shows once', () => {
    const tiles = favouriteTiles([contact('a', 'Ana'), contact('a', 'Ana'), contact('b', 'Bia')], ['a', 'b', 'a'])
    expect(tiles.map(tile => tile.id)).toEqual(['a', 'b'])
  })

  test('the first name alone, and the surname initial when another favourite shares the first name', () => {
    const tiles = favouriteTiles(
      [contact('a', 'Ana Souza'), contact('b', 'ana lima'), contact('c', 'Caio Prado'), contact('d', 'Ána')],
      ['a', 'b', 'c', 'd'],
    )
    expect(tiles.map(tile => tile.label)).toEqual(['Ana S.', 'ana L.', 'Caio', 'Ána'])
    const two = favouriteTiles([contact('a', 'Lia Reis'), contact('b', 'Lia Mota')], ['a', 'b'])
    expect(two.map(tile => tile.label)).toEqual(['Lia R.', 'Lia M.'])
  })

  test('a name with spaces around it, or of one word only, is read as written', () => {
    const tiles = favouriteTiles([contact('a', '  Rui  '), contact('b', '😀 Lia')], ['a', 'b'])
    expect(tiles.map(tile => tile.label)).toEqual(['Rui', '😀'])
  })

  test('nothing kept draws nothing', () => {
    expect(favouriteTiles([contact('a', 'Ana')], [])).toEqual([])
  })
})

describe('reorderedFavourites', () => {
  test('the drawn ones take the new order', () => {
    expect(reorderedFavourites(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b'])
  })

  test('a kept id that was not drawn keeps its place', () => {
    expect(reorderedFavourites(['a', 'gone', 'b', 'c'], ['c', 'b', 'a'])).toEqual(['c', 'gone', 'b', 'a'])
  })

  test('a drawn id that is not kept is never added', () => {
    expect(reorderedFavourites(['a', 'b'], ['x', 'b', 'a'])).toEqual(['b', 'a'])
  })
})

test('withoutFavourite drops that id only', () => {
  expect(withoutFavourite(['a', 'b', 'c'], 'b')).toEqual(['a', 'c'])
  expect(withoutFavourite(['a'], 'x')).toEqual(['a'])
})

// One word leaves organise mode on Home, Carteiras, Exploradores and Send's favourites (open question 9).
test('Portuguese leaves organise mode with Pronto', () => {
  expect(i18n.getFixedT('pt-BR')('home.done')).toBe('Pronto')
})
