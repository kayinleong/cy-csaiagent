/**
 * app/[lang]/(admin)/inventory/link-label.ts
 *
 * A short, readable label for a collateral link in the inventory panel
 * (quick-kayinleong-116). Live links are long Firebase download URLs and share links; showing
 * the whole URL would wrap into noise. The label is the file name when the path has one
 * ("poster.pdf"), otherwise the host ("drive.google.com"); the full URL stays in the link's
 * `title` and `href`.
 */

/** File name of the link's path, else its host, else the URL itself. Never throws. */
export function linkLabel(url: string): string {
  try {
    const parsed = new URL(url)
    // Firebase Storage download URLs hold the object path in one encoded segment ("…/o/collateral%2Fp%2Fposter.pdf").
    const last = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
    const decoded = decodeURIComponent(last)
    const name = decoded.split('/').filter(Boolean).pop() ?? ''
    if (/\.[a-z0-9]{2,5}$/i.test(name)) return name
    return parsed.hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}
