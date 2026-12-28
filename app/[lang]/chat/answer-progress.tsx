/**
 * app/[lang]/chat/answer-progress.tsx — the card shown in place of an in-flight answer
 * (quick-kayinleong-118).
 *
 * The chat used to render the model's narration ("Let me search the inventory now.") and the
 * raw answer envelope as they were typed out. The owner asked for that to be hidden behind
 * an animation. This card replaces the message body while the turn is pending; the stage
 * label follows real stream events (see answer-progress-stage.ts), not a timer.
 *
 * Render-only (no state): moving to a new stage re-keys the label, which replays its short
 * fade-up. Styles live in app/globals.css under [data-slot='answer-progress'] — compositor
 * properties only, and no loops under prefers-reduced-motion.
 *
 * Accessibility: role="status" + aria-live="polite", with the stage label as both the visible
 * text and the accessible name. The skeleton is decoration and is aria-hidden.
 */

import { useTranslations } from 'next-intl'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import {
  progressLabelKey,
  type ProgressPillar,
  type ProgressStage,
} from './answer-progress-stage'

interface AnswerProgressProps {
  stage?: ProgressStage
  pillar?: ProgressPillar
  className?: string
}

export function AnswerProgress({ stage = 'reading', pillar, className }: AnswerProgressProps) {
  const t = useTranslations('chat.progress')
  const label = t(progressLabelKey(pillar, stage))

  return (
    <Card
      data-slot="answer-progress"
      data-stage={stage}
      data-size="sm"
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cn(
        // Same shape, ring and surface as the assistant answer card in message-list.tsx.
        'w-72 max-w-[90%] rounded-2xl rounded-bl-md',
        'bg-card ring-1 ring-foreground/10 shadow-sm',
        className,
      )}
    >
      <CardContent className="px-4 py-3 text-sm md:text-[0.8125rem] leading-relaxed">
        <div className="flex items-center gap-2.5">
          {/* The one lime element. */}
          <span
            data-slot="answer-progress-mark"
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-primary"
          />
          <span
            key={stage}
            data-slot="answer-progress-label"
            className="inline-block text-muted-foreground"
          >
            {label}
          </span>
        </div>
        <div aria-hidden="true" className="mt-3 flex flex-col gap-2">
          <span data-slot="answer-progress-line" className="block h-2 w-full rounded-full bg-muted" />
          <span data-slot="answer-progress-line" className="block h-2 w-5/6 rounded-full bg-muted" />
          <span data-slot="answer-progress-line" className="block h-2 w-2/3 rounded-full bg-muted" />
        </div>
      </CardContent>
    </Card>
  )
}
