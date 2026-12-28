/**
 * serialize-project.test.ts (quick-kayinleong-114)
 *
 * Proves the project doc crossing the RSC -> Client boundary holds only plain values
 * ("Only plain objects... can be passed to Client Components"), using fake Firestore
 * Timestamp / VectorValue / DocumentReference classes.
 */

import { describe, it, expect } from 'vitest'
import { serializeProjectData } from './serialize-project'
import type { ProjectDoc } from '@/src/firebase/collections'

class FakeTimestamp {
  constructor(private readonly ms: number) {}
  toDate() {
    return new Date(this.ms)
  }
}
class FakeVectorValue {
  constructor(public readonly values: number[]) {}
  toArray() {
    return this.values
  }
}
class FakeDocRef {
  path = 'projects/x'
}

/** Walks the value; every object must be a Date, an array, or a plain object. */
function assertOnlyPlain(value: unknown, path = '$'): void {
  if (value === null || typeof value !== 'object') {
    expect(typeof value, path).not.toBe('function')
    return
  }
  if (value instanceof Date) return
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertOnlyPlain(v, `${path}[${i}]`))
    return
  }
  const proto = Object.getPrototypeOf(value)
  expect(proto === Object.prototype || proto === null, `${path} has non-plain prototype`).toBe(true)
  for (const [k, v] of Object.entries(value)) assertOnlyPlain(v, `${path}.${k}`)
}

function liveShapedDoc(): ProjectDoc {
  return {
    tenantId: 'd2',
    name: 'Test Tower',
    status: 'active',
    priceBand: '800k_1.2m',
    priceValue: 900_000,
    tenure: 'Freehold',
    vpStatus: true,
    vpDate: new FakeTimestamp(Date.UTC(2026, 0, 15)),
    bumiQuota: false,
    foreignEligible: true,
    description: 'desc',
    locationText: 'Cheras',
    bedrooms: 3,
    clientWorkbookImportedAt: new FakeTimestamp(Date.UTC(2026, 5, 1)),
    clientFacts: { developer: 'Dev' },
    unitTypes: [
      { type: 'A', bedrooms: 3, importedAt: new FakeTimestamp(1), ref: new FakeDocRef() },
    ],
    embedding: new FakeVectorValue([0.1, 0.2]),
  } as unknown as ProjectDoc
}

describe('serializeProjectData', () => {
  it('drops embedding (VectorValue and plain number[])', () => {
    expect('embedding' in serializeProjectData(liveShapedDoc())).toBe(false)
    const arr = { ...liveShapedDoc(), embedding: [0.1, 0.2] } as unknown as ProjectDoc
    expect('embedding' in serializeProjectData(arr)).toBe(false)
  })

  it('keeps vpDate as a Date, converted from a Timestamp', () => {
    const out = serializeProjectData(liveShapedDoc())
    expect(out.vpDate).toBeInstanceOf(Date)
    expect(out.vpDate?.toISOString()).toBe('2026-01-15T00:00:00.000Z')
  })

  it('returns vpDate null when missing or not date-like', () => {
    const d = { ...liveShapedDoc(), vpDate: null } as unknown as ProjectDoc
    expect(serializeProjectData(d).vpDate).toBeNull()
    const e = { ...liveShapedDoc(), vpDate: new FakeVectorValue([1]) } as unknown as ProjectDoc
    expect(serializeProjectData(e).vpDate).toBeNull()
  })

  it('converts clientWorkbookImportedAt and a nested unitTypes Timestamp to Date', () => {
    const out = serializeProjectData(liveShapedDoc())
    expect(out.clientWorkbookImportedAt).toBeInstanceOf(Date)
    const ut = out.unitTypes as unknown as Array<Record<string, unknown>>
    expect(ut[0].importedAt).toBeInstanceOf(Date)
    expect(ut[0].type).toBe('A')
  })

  it('drops other non-plain instances (DocumentReference) at depth', () => {
    const out = serializeProjectData(liveShapedDoc())
    const ut = out.unitTypes as unknown as Array<Record<string, unknown>>
    expect('ref' in ut[0]).toBe(false)
  })

  it('contains only plain objects and survives structuredClone', () => {
    const out = serializeProjectData(liveShapedDoc())
    assertOnlyPlain(out)
    expect(() => structuredClone(out)).not.toThrow()
    const cloned = structuredClone(out)
    expect(cloned.name).toBe('Test Tower')
    expect(cloned.priceValue).toBe(900_000)
  })

  it('keeps plain nested objects, arrays and primitives intact', () => {
    const out = serializeProjectData(liveShapedDoc())
    expect(out.clientFacts).toEqual({ developer: 'Dev' })
    expect(out.status).toBe('active')
    expect(out.vpStatus).toBe(true)
  })

  it('does not mutate its input', () => {
    const doc = liveShapedDoc()
    serializeProjectData(doc)
    expect(doc.embedding).toBeInstanceOf(FakeVectorValue)
    expect(doc.vpDate).toBeInstanceOf(FakeTimestamp)
  })
})
