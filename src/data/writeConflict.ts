/** Optimistic concurrency for forms which may remain open across a live update.
 * Throw from the transaction callback so Firestore never commits a partial edit. */
export class WriteConflictError extends Error {
  override name = 'WriteConflictError';
  readonly reason: 'missing' | 'changed' | 'exists';

  constructor(reason: WriteConflictError['reason']) {
    super(`Document conflict: ${reason}`);
    this.reason = reason;
  }
}

export function nextRevision(item: { revision?: number }): number {
  const revision = item.revision ?? 0;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw new WriteConflictError('changed');
  }
  return revision + 1;
}

// The student and session models contain plain maps, ordered arrays and
// scalars. Firestore does not preserve the insertion order of map keys.
// Compare content as well as revision: a pre-upgrade client can write
// without incrementing it, and legacy records have no revision at all.
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, i) => sameValue(value, b[i]))
    );
  }
  if (
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) => Object.hasOwn(b, key) && sameValue(Reflect.get(a, key), Reflect.get(b, key)),
    )
  );
}

export function assertUnchanged<T extends { id: string }>(
  expected: T,
  current: T | undefined,
): asserts current is T {
  if (!current) throw new WriteConflictError('missing');
  if (!sameValue(expected, current)) throw new WriteConflictError('changed');
}
