/**
 * app/[lang]/(admin)/inventory/serialize-project.ts
 *
 * Pure helper: turns a Firestore project doc into a plain, client-safe copy for the
 * RSC -> Client boundary (quick-kayinleong-114).
 *
 * React's Server -> Client serializer rejects class instances ("Only plain objects,
 * and a few built-ins, can be passed to Client Components"). A live project doc holds
 * several: `vpDate` and `clientWorkbookImportedAt` are Firestore Timestamps, and
 * `embedding` can be a Firestore VectorValue. This helper:
 *   - drops `embedding` (the client never needs it; 1024 floats per project),
 *   - converts every Timestamp-like value (has a `toDate()` function) to a `Date`, at any depth,
 *   - drops any other non-plain class instance (DocumentReference, GeoPoint, VectorValue...),
 *   - keeps plain objects, arrays, primitives and `Date` as they are.
 * `vpDate` stays a real `Date` (or null) because ProjectList / ProjectForm guard on
 * `vpDate instanceof Date`.
 *
 * Core/shell rule: no Next imports here; pure and unit-testable.
 */

import type { ProjectDoc } from '@/src/firebase/collections'

/** The client-facing shape of a project doc: no embedding, no Timestamp. */
export type ClientProjectData = Omit<
  ProjectDoc,
  'vpDate' | 'embedding' | 'clientWorkbookImportedAt'
> & {
  vpDate: Date | null
  clientWorkbookImportedAt?: Date
}

/** Marker for "drop this value" so a legitimate `undefined`/`null` is not confused with it. */
const DROP = Symbol('drop')

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hasToDate(value: object): value is { toDate: () => Date } {
  return typeof (value as { toDate?: unknown }).toDate === 'function'
}

function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value
  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean') return value
  if (type !== 'object') return DROP // function, symbol, bigint

  const obj = value as object
  if (obj instanceof Date) return obj
  if (Array.isArray(obj)) {
    const out: unknown[] = []
    for (const item of obj) {
      const clean = sanitize(item)
      if (clean !== DROP) out.push(clean)
    }
    return out
  }
  if (hasToDate(obj)) {
    try {
      const d = obj.toDate()
      return d instanceof Date ? d : DROP
    } catch {
      return DROP
    }
  }
  if (!isPlainObject(obj)) return DROP

  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(obj)) {
    const clean = sanitize(v)
    if (clean !== DROP) out[key] = clean
  }
  return out
}

/** Firestore Timestamp (or Date) -> Date, null for anything else. */
function toDateOrNull(value: unknown): Date | null {
  const clean = sanitize(value)
  return clean instanceof Date ? clean : null
}

/**
 * Plain, client-safe copy of a project doc's data. Does not mutate the input.
 */
export function serializeProjectData(data: ProjectDoc): ClientProjectData {
  const clean = sanitize(data) as Record<string, unknown>
  delete clean.embedding // the client never needs the 1024-d vector
  return { ...clean, vpDate: toDateOrNull(data.vpDate) } as unknown as ClientProjectData
}
