/**
 * cleanup-data.serde.ts — lossless JSON encoding of Firestore document data, for the backup
 * the cleanup writes before its first delete and for `--restore` (quick-kayinleong-116).
 *
 * Firestore values JSON cannot carry are written as a tagged object `{ "__type": ... }`:
 *   timestamp  ISO string for reading, plus exact seconds/nanoseconds for the rebuild
 *   date       ISO string
 *   vector     embedding as a number array (rebuilt with FieldValue.vector)
 *   geopoint   latitude / longitude
 *   ref        document path (rebuilt through the caller's `refFor`)
 *   bytes      base64
 *   number     NaN / Infinity / -Infinity
 *
 * Importing `firebase-admin/firestore` does not initialise the Admin SDK; this module never
 * touches the network.
 */

import { FieldValue, GeoPoint, Timestamp } from 'firebase-admin/firestore'

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

const TAG = '__type'

function isRefLike(v: unknown): v is { path: string; firestore: unknown } {
  return typeof v === 'object' && v !== null && typeof (v as { path?: unknown }).path === 'string' && 'firestore' in v && typeof (v as { collection?: unknown }).collection !== 'function'
}

export function encodeValue(v: unknown): Json {
  if (v === null) return null
  if (v === undefined) throw new Error('undefined value in a Firestore document')
  switch (typeof v) {
    case 'string':
    case 'boolean':
      return v
    case 'number':
      if (Number.isNaN(v)) return { [TAG]: 'number', value: 'NaN' }
      if (v === Infinity) return { [TAG]: 'number', value: 'Infinity' }
      if (v === -Infinity) return { [TAG]: 'number', value: '-Infinity' }
      return v
    case 'object':
      break
    default:
      throw new Error(`cannot encode a value of type ${typeof v}`)
  }
  if (v instanceof Timestamp) {
    return { [TAG]: 'timestamp', iso: v.toDate().toISOString(), seconds: v.seconds, nanoseconds: v.nanoseconds }
  }
  if (v instanceof Date) return { [TAG]: 'date', iso: v.toISOString() }
  if (v instanceof GeoPoint) return { [TAG]: 'geopoint', latitude: v.latitude, longitude: v.longitude }
  if (v instanceof Uint8Array) return { [TAG]: 'bytes', base64: Buffer.from(v).toString('base64') }
  if (Array.isArray(v)) return v.map(encodeValue)
  const ctor = (v as { constructor?: { name?: string } }).constructor?.name
  if (ctor === 'VectorValue' && typeof (v as { toArray?: unknown }).toArray === 'function') {
    return { [TAG]: 'vector', values: (v as { toArray(): number[] }).toArray() }
  }
  if (isRefLike(v) && ctor === 'DocumentReference') return { [TAG]: 'ref', path: v.path }
  if (ctor !== 'Object' && ctor !== undefined) throw new Error(`cannot encode an object of class ${ctor}`)
  const out: { [k: string]: Json } = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (k === TAG) throw new Error(`a document field is named ${TAG}; the backup format cannot carry it`)
    out[k] = encodeValue(val)
  }
  return out
}

export function encodeData(data: Record<string, unknown>): { [k: string]: Json } {
  const e = encodeValue(data)
  return e as { [k: string]: Json }
}

export function decodeValue(v: Json, refFor: (path: string) => unknown): unknown {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, refFor))
  const t = (v as { [k: string]: Json })[TAG]
  if (typeof t === 'string') {
    const o = v as { [k: string]: Json }
    switch (t) {
      case 'timestamp':
        return new Timestamp(o.seconds as number, o.nanoseconds as number)
      case 'date':
        return new Date(o.iso as string)
      case 'geopoint':
        return new GeoPoint(o.latitude as number, o.longitude as number)
      case 'bytes':
        return Buffer.from(o.base64 as string, 'base64')
      case 'vector':
        return FieldValue.vector(o.values as number[])
      case 'ref':
        return refFor(o.path as string)
      case 'number':
        return o.value === 'NaN' ? NaN : o.value === 'Infinity' ? Infinity : -Infinity
      default:
        throw new Error(`unknown backup type tag ${t}`)
    }
  }
  const out: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(v)) out[k] = decodeValue(val, refFor)
  return out
}

export function decodeData(data: { [k: string]: Json }, refFor: (path: string) => unknown): Record<string, unknown> {
  return decodeValue(data, refFor) as Record<string, unknown>
}

/** One backed-up doc, one line of the backup file. */
export interface BackupDoc {
  path: string
  data: { [k: string]: Json }
}
/** A field removed from a doc that is kept (agentProfiles.cohortId). */
export interface BackupFieldDelete {
  path: string
  field: string
  value: Json
}
export interface BackupHeader {
  kind: 'cleanup-116'
  fingerprint: string
  takenAt: string
  docCount: number
  fieldDeleteCount: number
}

// ─── Backup file layout ───────────────────────────────────────────────────────
// Valid JSON, written one entry per line so the runner can stream a large backup to disk and
// `--restore` can read it line by line:
//   {"kind":...,"docs":[
//   {"path":...,"data":...}
//   ,{"path":...,"data":...}
//   ],"fieldDeletes":[
//   {"path":...,"field":...,"value":...}
//   ]}

export const DOCS_END = '],"fieldDeletes":['
export const FILE_END = ']}'

export function headerLine(h: BackupHeader): string {
  return JSON.stringify(h).slice(0, -1) + ',"docs":['
}
export function docLine(d: BackupDoc, first: boolean): string {
  return (first ? '' : ',') + JSON.stringify(d)
}
export function fieldDeleteLine(f: BackupFieldDelete, first: boolean): string {
  return (first ? '' : ',') + JSON.stringify(f)
}

export interface ParsedBackup {
  header: BackupHeader
  docs: BackupDoc[]
  fieldDeletes: BackupFieldDelete[]
}

export function parseBackup(text: string): ParsedBackup {
  const lines = text.split('\n').filter((l) => l !== '')
  if (lines.length < 3) throw new Error('not a cleanup backup: too short')
  const header = JSON.parse(lines[0] + ']}') as BackupHeader & { docs: unknown[] }
  if (header.kind !== 'cleanup-116') throw new Error('not a quick-kayinleong-116 cleanup backup')
  const docs: BackupDoc[] = []
  const fieldDeletes: BackupFieldDelete[] = []
  let section: 'docs' | 'fields' = 'docs'
  let closed = false
  for (const line of lines.slice(1)) {
    if (line === DOCS_END) {
      section = 'fields'
      continue
    }
    if (line === FILE_END) {
      closed = true
      continue
    }
    const entry = JSON.parse(line.startsWith(',') ? line.slice(1) : line)
    if (section === 'docs') docs.push(entry as BackupDoc)
    else fieldDeletes.push(entry as BackupFieldDelete)
  }
  if (!closed) throw new Error('the backup file is truncated (no closing line)')
  const { docs: _d, ...rest } = header
  void _d
  const h = rest as BackupHeader
  if (docs.length !== h.docCount || fieldDeletes.length !== h.fieldDeleteCount) {
    throw new Error(`the backup holds ${docs.length} docs / ${fieldDeletes.length} fields but its header says ${h.docCount} / ${h.fieldDeleteCount}`)
  }
  return { header: h, docs, fieldDeletes }
}
