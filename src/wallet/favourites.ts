import type { ContactPhoto } from './contactRecords'

// What Send's favourites row draws and writes, kept out of the screen so it is tested directly. The
// favourites themselves live in contactRecords.ts, its single writer; this module only reads the list it
// is given and returns the next one.

export type FavouriteTile = {
  id: string
  name: string
  address: string
  // The first name, with the surname's initial when another tile shares that first name.
  label: string
  // Set by the screen from the records, bound to the address the contact has now (I9).
  photo?: ContactPhoto | null
}

const words = (name: string): string[] => name.trim().split(/\s+/u).filter(word => word.length > 0)

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

/**
 * The favourites that are contacts of this list, in the kept order, each once. A kept id with no
 * contact behind it draws nothing, since the list it came from may simply not have it.
 */
export function favouriteTiles(
  contacts: readonly { id: string; name: string; address: string }[],
  ids: readonly string[],
): FavouriteTile[] {
  const byId = new Map<string, { id: string; name: string; address: string }>()
  for (const contact of contacts) {
    if (!byId.has(contact.id)) {
      byId.set(contact.id, contact)
    }
  }
  const seen = new Set<string>()
  const chosen: { id: string; name: string; address: string }[] = []
  for (const id of ids) {
    const contact = byId.get(id)
    if (contact !== undefined && !seen.has(id)) {
      seen.add(id)
      chosen.push(contact)
    }
  }
  const firstOf = (name: string): string => words(name)[0] ?? name.trim()
  const shared = new Map<string, number>()
  for (const contact of chosen) {
    const key = fold(firstOf(contact.name))
    shared.set(key, (shared.get(key) ?? 0) + 1)
  }
  return chosen.map(contact => {
    const parts = words(contact.name)
    const first = firstOf(contact.name)
    const last = parts.length > 1 ? parts[parts.length - 1]! : null
    const twin = (shared.get(fold(first)) ?? 0) > 1
    const initial = last === null ? '' : (Array.from(last)[0] ?? '').toLocaleUpperCase()
    return {
      id: contact.id,
      name: contact.name,
      address: contact.address,
      label: twin && initial !== '' ? `${first} ${initial}.` : first,
    }
  })
}

/**
 * The kept favourites after the drawn ones were put in `drawn` order. The drawn ones take the places
 * they held among themselves, in their new order, and an id that was not drawn keeps its own place, so
 * a favourite missing from one read of the contacts is never dropped by reordering the others.
 */
export function reorderedFavourites(kept: readonly string[], drawn: readonly string[]): string[] {
  const once = [...new Set(kept)]
  const moving = new Set(drawn)
  const queue = [...moving].filter(id => once.includes(id))
  return once.map(id => (moving.has(id) ? queue.shift()! : id))
}

/** The kept favourites without `id`. The contact itself is never touched. */
export function withoutFavourite(kept: readonly string[], id: string): string[] {
  return kept.filter(each => each !== id)
}
