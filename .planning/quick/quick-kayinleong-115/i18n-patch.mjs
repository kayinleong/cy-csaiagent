#!/usr/bin/env node
/**
 * quick-kayinleong-115: apply an i18n patch to en/ms/zh under a lock, so parallel executors
 * never overwrite each other's keys. The three files round-trip exactly through
 * JSON.stringify(_, null, 2) + '\n' (checked 2026-12-28).
 *
 *   node .planning/quick/quick-kayinleong-115/i18n-patch.mjs <patch.json>
 *
 * patch.json:
 *   { "set":    { "en": { "inventory.searchPlaceholder": "Search" }, "ms": {…}, "zh": {…} },
 *     "delete": ["kb.someOldKey"] }
 *
 * Every key you set must be set in all three languages (parity). Dotted paths create nested
 * objects. A delete removes the key from all three files.
 */
import { readFileSync, writeFileSync, mkdirSync, rmdirSync } from 'node:fs'

const LOCK = 'src/i18n/messages/.patch-lock'
const LANGS = ['en', 'ms', 'zh']

const patch = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const set = patch.set ?? {}
const del = patch.delete ?? []

const keysOf = (l) => Object.keys(set[l] ?? {}).sort().join('|')
if (LANGS.some((l) => keysOf(l) !== keysOf('en'))) {
  console.error('parity: en, ms and zh must set the same keys')
  process.exit(1)
}

function acquire() {
  for (let i = 0; i < 200; i++) {
    try {
      mkdirSync(LOCK)
      return
    } catch {
      const until = Date.now() + 50
      while (Date.now() < until) { /* spin briefly */ }
    }
  }
  console.error('could not take the i18n lock')
  process.exit(1)
}

acquire()
try {
  for (const lang of LANGS) {
    const path = `src/i18n/messages/${lang}.json`
    const doc = JSON.parse(readFileSync(path, 'utf8'))
    for (const [dotted, value] of Object.entries(set[lang] ?? {})) {
      const parts = dotted.split('.')
      let node = doc
      for (const p of parts.slice(0, -1)) node = node[p] ??= {}
      node[parts.at(-1)] = value
    }
    for (const dotted of del) {
      const parts = dotted.split('.')
      let node = doc
      for (const p of parts.slice(0, -1)) node = node?.[p]
      if (node && typeof node === 'object') delete node[parts.at(-1)]
    }
    writeFileSync(path, JSON.stringify(doc, null, 2) + '\n')
  }
  console.log(`applied: ${Object.keys(set.en ?? {}).length} set, ${del.length} deleted`)
} finally {
  rmdirSync(LOCK)
}
