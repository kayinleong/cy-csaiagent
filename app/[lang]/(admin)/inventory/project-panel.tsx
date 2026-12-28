'use client'

/**
 * app/[lang]/(admin)/inventory/project-panel.tsx
 *
 * Right-side slide-out panel for one project (quick-kayinleong-116).
 *
 * Edit and Collateral used to expand a form UNDER the table, which nobody noticed without
 * scrolling. The panel opens on top of the page instead: full width on a phone, about 640px on a
 * desktop, scrollable inside. Its title is the project name, and it has two tabs:
 *   - Details: the existing edit form (same fields, validation and server action);
 *   - Collateral: what is already on file, then "Add collateral".
 *
 * The table's page, sort, filter and search live in the parent and are untouched by opening or
 * closing the panel.
 */

import { useTranslations } from 'next-intl'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProjectForm } from './project-form'
import { CollateralPanel } from './collateral-panel'
import type { ClientProjectData } from './serialize-project'

export type PanelTab = 'details' | 'collateral'

interface ProjectPanelProps {
  /** The project to show; null keeps the panel closed. */
  project: { id: string; data: ClientProjectData } | null
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  /** Close the panel (backdrop click, Escape, the close button). */
  onClose: () => void
  /** Called after the edit form saved; the parent closes the panel and refreshes the list. */
  onSaved: () => void
  lang: string
}

export function ProjectPanel({ project, tab, onTabChange, onClose, onSaved, lang }: ProjectPanelProps) {
  const t = useTranslations('inventory')

  return (
    <Sheet open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full overflow-hidden data-[side=right]:w-full data-[side=right]:sm:max-w-[640px]"
      >
        {project && (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle className="text-lg [overflow-wrap:anywhere]">{project.data.name}</SheetTitle>
              <SheetDescription className={project.data.locationText ? undefined : 'sr-only'}>
                {project.data.locationText || t('panelDescription')}
              </SheetDescription>
            </SheetHeader>

            <Tabs
              value={tab}
              onValueChange={(v) => onTabChange(v === 'collateral' ? 'collateral' : 'details')}
              className="min-h-0 flex-1 gap-0"
            >
              <div className="px-4 pb-3">
                <TabsList className="w-full sm:w-fit">
                  <TabsTrigger value="details">{t('panelTabDetails')}</TabsTrigger>
                  <TabsTrigger value="collateral">{t('collateralSection')}</TabsTrigger>
                </TabsList>
              </div>

              {/* Each tab scrolls inside the panel; the header and the tab switch stay put. */}
              <TabsContent value="details" className="min-h-0 overflow-y-auto px-4 pb-6">
                <ProjectForm
                  key={project.id}
                  embedded
                  projectId={project.id}
                  initialValues={{
                    name: project.data.name,
                    status: project.data.status,
                    priceValue: project.data.priceValue,
                    tenure: project.data.tenure,
                    bedrooms: project.data.bedrooms,
                    locationText: project.data.locationText,
                    description: project.data.description,
                    vpStatus: project.data.vpStatus,
                    vpDate: project.data.vpDate instanceof Date ? project.data.vpDate : null,
                    bumiQuota: project.data.bumiQuota,
                    foreignEligible: project.data.foreignEligible,
                  }}
                  onSuccess={onSaved}
                  onCancel={onClose}
                />
              </TabsContent>

              <TabsContent value="collateral" className="min-h-0 overflow-y-auto px-4 pb-6">
                <CollateralPanel key={project.id} projectId={project.id} lang={lang} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
