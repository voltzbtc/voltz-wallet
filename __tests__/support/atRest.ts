// What an animated value draws right now, for a style read off the element rather than off its host.
export function drawn(value: unknown): unknown {
  const node = value as { __getValue?: () => unknown } | null | undefined
  return typeof node?.__getValue === 'function' ? node.__getValue() : value
}

// Whether a transform moves nothing. With reduced motion an animated style keeps its transform and closes
// its values (hooks/useReduceMotion.ts), so what a test asks is where the view stands.
export function atRest(transform: unknown): boolean {
  return (
    Array.isArray(transform) &&
    transform.length > 0 &&
    transform.every(step =>
      Object.entries(step as Record<string, unknown>).every(
        ([kind, value]) => drawn(value) === (kind.startsWith('scale') ? 1 : 0),
      ),
    )
  )
}
