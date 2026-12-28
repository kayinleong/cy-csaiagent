'use client'

/**
 * app/[lang]/_components/add-panel.tsx
 *
 * Collapsed "Add …" section for the admin list pages (quick-kayinleong-115, U2).
 *
 * The add form used to sit open above the list and push it off the screen. This keeps the
 * form where it was in the page order but starts it behind a button: the button opens it in
 * place, and while it is open the same button reads "Cancel" and closes it again (the form
 * is unmounted, so cancelling discards what was typed). The form brings its own heading, so
 * the panel adds none.
 */

import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

interface AddPanelProps {
  /** Button label while collapsed, e.g. "Add document". */
  label: string
  /** Button label while open, e.g. "Cancel". */
  cancelLabel: string
  children: ReactNode
}

export function AddPanel({ label, cancelLabel, children }: AddPanelProps) {
  const [open, setOpen] = useState(false)

  return (
    <div>
      <Button
        type="button"
        variant={open ? 'ghost' : 'outline'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? cancelLabel : label}
      </Button>
      {open && <div className="mt-4">{children}</div>}
    </div>
  )
}
