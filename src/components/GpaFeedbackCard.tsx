import { motion } from 'framer-motion';
import { CheckCircle2, Info, LifeBuoy } from 'lucide-react';
import { FeedbackEvaluation } from '../lib/validation';
import { LUXURY_EASE } from './MotionPrimitives';

interface Props {
  feedback: FeedbackEvaluation;
}

export function GpaFeedbackCard({ feedback }: Props) {
  return (
    <motion.section
      aria-live="polite"
      initial={{ opacity: 0, y: 14, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.42, ease: LUXURY_EASE }}
      className="luxury-card-elevated rounded-2xl p-6 sm:p-8"
    >
      <div className="flex items-start gap-4">
        <div
          className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
            feedback.isUSupport
              ? 'border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] text-[var(--color-warn)]'
              : 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
          }`}
        >
          {feedback.isUSupport ? <LifeBuoy className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[var(--color-accent)] tabular-nums">
              {feedback.bandLabel}
            </p>
            <h3 className="font-display text-2xl sm:text-[26px] font-semibold text-[var(--color-ink)]">
              {feedback.heading}
            </h3>
          </div>

          <p className="text-[15px] leading-relaxed text-[var(--color-ink-secondary)] max-w-[66ch] font-light">
            {feedback.message}
          </p>

          {feedback.passedAllNotice && (
            <p className="text-sm font-medium text-[var(--color-ok)] flex items-center gap-2 pt-1">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedback.passedAllNotice}</span>
            </p>
          )}

          {feedback.nonGradeNote && (
            <p className="text-xs text-[var(--color-ink-secondary)] flex items-start gap-2 pt-3 border-t border-[var(--color-line)]">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-ink-muted)]" />
              <span>{feedback.nonGradeNote}</span>
            </p>
          )}
        </div>
      </div>
    </motion.section>
  );
}
