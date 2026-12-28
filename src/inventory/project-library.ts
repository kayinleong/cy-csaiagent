/**
 * src/inventory/project-library.ts
 *
 * Read-only "what is already on file for this project" view for the admin inventory panel
 * (quick-kayinleong-116):
 *   (a) the project's collateral links, de-duplicated by link and grouped by type;
 *   (b) the knowledge-base documents that belong to the project (superseded versions left out).
 *
 * Admin-gated: `readProjectLibrary` calls `assertAdmin` first, like every other inventory read.
 *
 * Projection: collateral reads only `type / lang / externalUrl / storagePath`; KB reads only
 * `title / lang / status / version / category`. No embedding, no chunk text ever leaves here.
 *
 * How a KB document is tied to a project: kbDocs carry no projectId. The ingest paths write the
 * project's name as `category` on every Finder document, and as the title subject
 * ("<name> — <file>", "WhatsApp — <name>"). `kbDocBelongsToProject` is the same exact, normalised
 * match the Finder's `projectDetail` uses (src/agents/finder/tools.ts), with no fuzzy fallback: a
 * near-miss name would list another project's documents here.
 *
 * Core/shell rule: no import from app/ or next. The pure helpers are exported for unit tests.
 */

import { collateralRef, kbDocsRef, projectsRef } from '@/src/firebase/collections'
import type { AuthenticatedUser } from '@/src/firebase/auth'
import { assertAdmin } from '@/src/inventory/crud'

// ─── Types ──────────────────────────────────────────────────────────────────────

/** One distinct collateral link of a project. */
export interface LibraryCollateralItem {
  /** Id of the first collateral doc that carried this link (stable React key). */
  id: string
  lang: string
  /** A web link (http/https), or null when the item only has a storage path (not web-addressable). */
  url: string | null
  /** The storage path, shown as a hint when there is no web link. */
  storagePath: string | null
}

export interface LibraryCollateralGroup {
  type: string
  items: LibraryCollateralItem[]
}

export interface LibraryKbDoc {
  id: string
  title: string
  lang: string
  status: 'published' | 'unpublished'
  version: number
}

export interface ProjectLibrary {
  /** Distinct links, grouped by type. Groups and items are in a stable order. */
  collateral: LibraryCollateralGroup[]
  /** Number of distinct links across all groups. */
  collateralCount: number
  /** Documents of the project, superseded versions excluded, published first. */
  kbDocs: LibraryKbDoc[]
}

/** The raw fields the collateral projection reads. */
export interface RawCollateral {
  id: string
  type?: unknown
  lang?: unknown
  externalUrl?: unknown
  storagePath?: unknown
}

/** The raw fields the KB projection reads. */
export interface RawKbDoc {
  id: string
  title?: unknown
  lang?: unknown
  status?: unknown
  version?: unknown
  category?: unknown
}

// ─── Pure helpers ───────────────────────────────────────────────────────────────

/** Only http(s) links are rendered as links; anything else (javascript:, data:, a bare path) is not. */
export function webUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Does this KB document belong to the named project? Exact after normalisation: the
 * `category` equals the project name, or the title's subject ("<name> — file",
 * "WhatsApp — <name>") does. Mirrors `kbDocBelongsToProject` in the Finder tools.
 */
export function kbDocBelongsToProject(doc: { title?: unknown; category?: unknown }, projectName: string): boolean {
  const key = norm(projectName)
  if (!key) return false
  if (typeof doc.category === 'string' && norm(doc.category) === key) return true
  const subject = norm(String(doc.title ?? '').replace(/^WhatsApp\s*—\s*/i, '').split('—')[0] ?? '')
  return subject === key
}

/**
 * De-duplicate collateral by link (the live data repeats the same project + link many times),
 * then group by type. The link is the web URL when there is one, else the storage path; an item
 * with neither is dropped (nothing to show).
 */
export function groupCollateral(rows: RawCollateral[]): { groups: LibraryCollateralGroup[]; count: number } {
  const seen = new Set<string>()
  const byType = new Map<string, LibraryCollateralItem[]>()
  let count = 0

  for (const row of rows) {
    const url = webUrl(row.externalUrl)
    const storagePath = typeof row.storagePath === 'string' && row.storagePath.trim() !== '' ? row.storagePath.trim() : null
    const link = url ?? storagePath
    if (!link) continue
    if (seen.has(link)) continue
    seen.add(link)

    const type = typeof row.type === 'string' && row.type.trim() !== '' ? row.type.trim() : 'other'
    const item: LibraryCollateralItem = {
      id: row.id,
      lang: typeof row.lang === 'string' ? row.lang : '',
      url,
      storagePath,
    }
    const list = byType.get(type)
    if (list) list.push(item)
    else byType.set(type, [item])
    count += 1
  }

  const groups = [...byType.entries()]
    .map(([type, items]) => ({
      type,
      items: items.sort((a, b) => (a.url ?? a.storagePath ?? '').localeCompare(b.url ?? b.storagePath ?? '')),
    }))
    .sort((a, b) => a.type.localeCompare(b.type))
  return { groups, count }
}

/**
 * The project's KB documents: this project's only, each once, superseded versions dropped,
 * published before drafts, then by title. A missing status reads as a draft (legacy docs).
 */
export function selectProjectKbDocs(rows: RawKbDoc[], projectName: string): LibraryKbDoc[] {
  const seen = new Set<string>()
  const out: LibraryKbDoc[] = []
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    if (row.status === 'superseded') continue
    if (!kbDocBelongsToProject(row, projectName)) continue
    out.push({
      id: row.id,
      title: typeof row.title === 'string' && row.title !== '' ? row.title : row.id,
      lang: typeof row.lang === 'string' ? row.lang : '',
      status: row.status === 'published' ? 'published' : 'unpublished',
      version: typeof row.version === 'number' ? row.version : 1,
    })
  }
  return out.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'published' ? -1 : 1
    return a.title.localeCompare(b.title)
  })
}

// ─── Read ───────────────────────────────────────────────────────────────────────

/**
 * Everything already on file for one project. Admin-gated.
 *
 * @throws Error('Forbidden…') for a non-admin; Error('Project not found') for an unknown id.
 */
export async function readProjectLibrary(user: AuthenticatedUser, projectId: string): Promise<ProjectLibrary> {
  assertAdmin(user)

  const projectSnap = await projectsRef().doc(projectId).get()
  const name = projectSnap.data()?.name
  if (!projectSnap.exists || typeof name !== 'string' || name.trim() === '') {
    throw new Error('Project not found')
  }

  const titlePrefix = `${name} — `
  const kbFields = ['title', 'lang', 'status', 'version', 'category'] as const

  const [collateralSnap, byCategory, byTitlePrefix, byWhatsApp] = await Promise.all([
    collateralRef()
      .where('projectId', '==', projectId)
      .select('type', 'lang', 'externalUrl', 'storagePath')
      .get(),
    kbDocsRef()
      .where('category', '==', name)
      .select(...kbFields)
      .get(),
    kbDocsRef()
      .where('title', '>=', titlePrefix)
      .where('title', '<', `${titlePrefix}\uf8ff`)
      .select(...kbFields)
      .get(),
    kbDocsRef()
      .where('title', '==', `WhatsApp — ${name}`)
      .select(...kbFields)
      .get(),
  ])

  const { groups, count } = groupCollateral(
    collateralSnap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })),
  )
  const kbDocs = selectProjectKbDocs(
    [...byCategory.docs, ...byTitlePrefix.docs, ...byWhatsApp.docs].map((d) => ({
      ...(d.data() as Record<string, unknown>),
      id: d.id,
    })),
    name,
  )

  return { collateral: groups, collateralCount: count, kbDocs }
}
