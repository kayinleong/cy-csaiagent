'use server'

/**
 * app/[lang]/(admin)/inventory/actions.ts
 *
 * Server Actions for the inventory admin manager (ADMIN-04).
 *
 * Mirrors app/[lang]/(admin)/kb/actions.ts: getSessionUser() reads the __session
 * cookie and builds a synthetic Request for requireUser(). Each action:
 *   1. Calls getSessionUser() — re-checks admin role (defense-in-depth: the RSC
 *      page also gates, but Server Actions are callable directly).
 *   2. Calls the matching src/inventory core function (which ALSO calls assertAdmin).
 *   3. Returns ActionResult { ok, error?, ... }.
 *
 * Threat model:
 *   T-03-22: Elevation of privilege — every SA re-checks admin via getSessionUser()
 *             AND the core assertAdmin (two independent gates).
 *   T-116-01: Information disclosure — loadProjectLibraryAction re-checks admin via
 *             getSessionUser() AND the core assertAdmin, and returns only the projected
 *             fields (no embeddings, no chunk text).
 *   T-03-25: Spoofing — role is read from the VERIFIED session token, never from
 *             the request body.
 *
 * References:
 *   - 03-08-PLAN.md Task 1
 *   - app/[lang]/(admin)/kb/actions.ts (getSessionUser pattern)
 *   - src/inventory/crud.ts (createProject/updateProject/hideProject/attachCollateral)
 *   - src/inventory/project-library.ts (readProjectLibrary — collateral + KB docs of a project)
 */

import { cookies } from 'next/headers'
import { requireUser } from '@/src/firebase/auth'
import {
  createProject,
  updateProject,
  hideProject,
  attachCollateral,
  type CreateProjectInput,
  type UpdateProjectPatch,
  type AttachCollateralInput,
} from '@/src/inventory/crud'
import { readProjectLibrary, type ProjectLibrary } from '@/src/inventory/project-library'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Extract the authenticated user from the __session cookie in a Server Action.
 *
 * Mirrors kb/actions.ts getSessionUser() exactly — admin re-check pattern.
 */
async function getSessionUser() {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('__session')
  if (!sessionCookie?.value) {
    throw new Error('Not authenticated')
  }
  const syntheticReq = new Request('https://d2.app/admin/inventory', {
    headers: { Authorization: `Bearer ${sessionCookie.value}` },
  })
  return requireUser(syntheticReq)
}

// ─── Action result types ──────────────────────────────────────────────────────

export interface InventoryActionResult {
  ok: boolean
  error?: string
  projectId?: string
  collateralId?: string
}

/** Result of loading what is already on file for a project (quick-kayinleong-116). */
export type ProjectLibraryResult =
  | { ok: true; library: ProjectLibrary }
  | { ok: false; error: string }

// ─── createProjectAction ──────────────────────────────────────────────────────

/**
 * Create a new project — admin re-checked via getSessionUser() + assertAdmin
 * inside createProject (T-03-22 defense-in-depth).
 */
export async function createProjectAction(input: CreateProjectInput): Promise<InventoryActionResult> {
  try {
    const user = await getSessionUser()
    const result = await createProject(user, input)
    return { ok: true, projectId: result.projectId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}

// ─── updateProjectAction ──────────────────────────────────────────────────────

/**
 * Update an existing project. Re-embeds only when embedding-relevant fields change
 * (Pitfall 8 delta check handled inside updateProject).
 */
export async function updateProjectAction(
  projectId: string,
  patch: UpdateProjectPatch,
): Promise<InventoryActionResult> {
  try {
    const user = await getSessionUser()
    await updateProject(user, projectId, patch)
    return { ok: true, projectId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}

// ─── hideProjectAction ────────────────────────────────────────────────────────

/**
 * Soft-hide a project by setting status:'hidden'. The project is excluded from
 * searchProjects (active-only gate) but NOT deleted — recoverable via unhide.
 */
export async function hideProjectAction(projectId: string): Promise<InventoryActionResult> {
  try {
    const user = await getSessionUser()
    await hideProject(user, projectId)
    return { ok: true, projectId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}

// ─── unhideProjectAction ─────────────────────────────────────────────────────

/**
 * Restore a hidden project to status:'active'.
 * Uses updateProject so priceBand/embedding delta logic is respected.
 */
export async function unhideProjectAction(projectId: string): Promise<InventoryActionResult> {
  try {
    const user = await getSessionUser()
    await updateProject(user, projectId, { status: 'active' })
    return { ok: true, projectId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}

// ─── attachCollateralAction ───────────────────────────────────────────────────

/**
 * Attach collateral (poster/video/fact_sheet) to a project.
 *
 * D-09 / C2: Accepts a Firebase Storage path OR a plain external URL.
 * NEVER a Drive-API integration — that is enforced in crud.ts and confirmed
 * by the T-03-24 grep gate on this file.
 */
export async function attachCollateralAction(
  projectId: string,
  collateral: AttachCollateralInput,
): Promise<InventoryActionResult> {
  try {
    const user = await getSessionUser()
    const result = await attachCollateral(user, projectId, collateral)
    return { ok: true, projectId, collateralId: result.collateralId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}

// ─── loadProjectLibraryAction ─────────────────────────────────────────────────

/**
 * Load what is already on file for one project: its distinct collateral links (grouped by type)
 * and its KB documents (superseded versions left out). Read-only, called when the admin opens
 * a project's Collateral tab, so the table page itself carries none of it.
 *
 * Admin re-checked via getSessionUser() + assertAdmin inside readProjectLibrary (T-116-01).
 */
export async function loadProjectLibraryAction(projectId: string): Promise<ProjectLibraryResult> {
  try {
    const user = await getSessionUser()
    if (typeof projectId !== 'string' || projectId.trim() === '') {
      return { ok: false, error: 'Missing project id' }
    }
    const library = await readProjectLibrary(user, projectId)
    return { ok: true, library }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return { ok: false, error: message }
  }
}
