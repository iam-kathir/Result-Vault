import { useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { GRADE_DISPLAY_LABELS, RESULT_STATUS_LABELS } from '../data/specConstants';
import {
  EditableSubjectRow,
  LatestStudentSnapshot,
  RosterRecord,
  SemesterCode,
} from '../types/domain';
import { LUXURY_EASE, SpringButton } from './MotionPrimitives';

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  submitting: boolean;
  roster: RosterRecord;
  semester: SemesterCode;
  subjects: EditableSubjectRow[];
  gpaNormalized: string;
  cgpaNormalized: string;
  extractedGpa?: string;
  previousSnapshot: LatestStudentSnapshot | null;
  activeSourceLabel?: string;
}

function formatSubjectOutcome(row: EditableSubjectRow): string {
  if (row.resultStatus === 'GRADED' || row.resultStatus === 'ATTENDED') {
    const gradeLabel = row.verifiedGrade
      ? GRADE_DISPLAY_LABELS[row.verifiedGrade as keyof typeof GRADE_DISPLAY_LABELS] || row.verifiedGrade
      : '—';
    return row.verifiedGradePoint ? `${gradeLabel} · GP ${row.verifiedGradePoint}` : gradeLabel;
  }
  if (row.resultStatus === 'ABSENT' || row.resultStatus === 'WITHDREW' || row.resultStatus === 'OTHER_OFFICIAL_STATUS') {
    const base = RESULT_STATUS_LABELS[row.resultStatus] || row.resultStatus;
    return row.officialStatusCode ? `${base} (${row.officialStatusCode})` : base;
  }
  if (row.resultStatus) {
    return RESULT_STATUS_LABELS[row.resultStatus] || row.resultStatus;
  }
  return '—';
}

function isPendingAcademicCode(value: string): boolean {
  const upper = value.trim().toUpperCase();
  return upper === 'NA' || upper === 'NR' || upper === 'PENDING';
}

export function SubmissionPreviewModal({
  open,
  onClose,
  onConfirm,
  submitting,
  roster,
  semester,
  subjects,
  gpaNormalized,
  cgpaNormalized,
  extractedGpa = '',
  previousSnapshot,
  activeSourceLabel = '',
}: Props) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, submitting, onClose]);

  const prevSubjectsByCode = useMemo(() => {
    const map = new Map<string, { status: string; grade: string; gp: string; code: string }>();
    if (!previousSnapshot?.subjects) return map;
    for (const s of previousSnapshot.subjects) {
      map.set(s.courseCode, {
        status: s.resultStatus || '',
        grade: s.verifiedGrade || '',
        gp: s.verifiedGradePoint || '',
        code: s.officialStatusCode || '',
      });
    }
    return map;
  }, [previousSnapshot]);

  const prevGpa = previousSnapshot?.summary?.semesterIiiGpa || '';
  const prevCgpa = previousSnapshot?.summary?.cgpaUpToSemesterIii || '';
  const nextRevisionNo = previousSnapshot ? previousSnapshot.history.revisionNo + 1 : 1;

  const subjectChanges = useMemo(() => {
    let ocrEditCount = 0;
    let revChangeCount = 0;

    const details = subjects.map((row) => {
      const notes: string[] = [];
      const ocrGrade = (row.ocrGrade || '').trim();
      const ocrGp = (row.ocrGradePoint || '').trim();
      const hasOcrBaseline = Boolean(ocrGrade || ocrGp);

      let editedVsOcr = false;
      if (hasOcrBaseline) {
        const gradeDiff = Boolean(ocrGrade && ocrGrade !== row.verifiedGrade && ocrGrade !== row.officialStatusCode);
        const gpDiff = Boolean(ocrGp && ocrGp !== row.verifiedGradePoint);
        if (gradeDiff || gpDiff) {
          editedVsOcr = true;
          ocrEditCount += 1;
          notes.push(`Edited from OCR: ${ocrGrade || '—'}${ocrGp ? ` · GP ${ocrGp}` : ''}`);
        }
      }

      const prev = prevSubjectsByCode.get(row.courseCode);
      let changedVsPrev = false;
      if (prev) {
        const diff =
          prev.status !== row.resultStatus ||
          prev.grade !== row.verifiedGrade ||
          prev.gp !== row.verifiedGradePoint ||
          prev.code !== row.officialStatusCode;
        if (diff) {
          changedVsPrev = true;
          revChangeCount += 1;
          const prevDisplay =
            prev.status === 'GRADED' || prev.status === 'ATTENDED'
              ? `${prev.grade || '—'}${prev.gp ? ` · GP ${prev.gp}` : ''}`
              : prev.code || RESULT_STATUS_LABELS[prev.status as keyof typeof RESULT_STATUS_LABELS] || prev.status || '—';
          notes.push(`Rev ${previousSnapshot?.history.revisionNo}: ${prevDisplay}`);
        }
      }

      return {
        row,
        editedVsOcr,
        changedVsPrev,
        notes,
        hasWarning: Boolean(row.lowConfidenceReason),
      };
    });

    return { details, ocrEditCount, revChangeCount };
  }, [subjects, prevSubjectsByCode, previousSnapshot]);

  const gpaChangedVsOcr = Boolean(extractedGpa && extractedGpa.trim() !== gpaNormalized.trim());
  const gpaChangedVsPrev = Boolean(prevGpa && prevGpa.trim() !== gpaNormalized.trim());
  const cgpaChangedVsPrev = Boolean(prevCgpa && prevCgpa.trim() !== cgpaNormalized.trim());
  const totalChanges =
    subjectChanges.ocrEditCount +
    subjectChanges.revChangeCount +
    (gpaChangedVsOcr ? 1 : 0) +
    (gpaChangedVsPrev ? 1 : 0) +
    (cgpaChangedVsPrev ? 1 : 0);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submission-preview-title"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => {
              if (!submitting) onClose();
            }}
            className="absolute inset-0 bg-black/75 backdrop-blur-[3px]"
          />

          {/* Modal Sheet */}
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.985 }}
            transition={{ duration: 0.22, ease: LUXURY_EASE }}
            className="relative z-10 w-full sm:max-w-2xl max-h-[92dvh] sm:max-h-[86vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[var(--color-line)] flex items-start justify-between gap-4 shrink-0">
              <div className="space-y-0.5 min-w-0">
                <h2
                  id="submission-preview-title"
                  className="font-display text-xl sm:text-2xl font-semibold text-[var(--color-ink)]"
                >
                  Review Semester {semester} entry
                </h2>
                <p className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums">
                  {previousSnapshot ? `Revision ${nextRevisionNo}` : 'Initial submission'}
                  {activeSourceLabel ? ` · ${activeSourceLabel}` : ''}
                  {totalChanges > 0
                    ? ` · ${subjectChanges.ocrEditCount > 0 ? `${subjectChanges.ocrEditCount} edited vs OCR` : ''}${
                        subjectChanges.ocrEditCount > 0 && subjectChanges.revChangeCount > 0 ? ' · ' : ''
                      }${subjectChanges.revChangeCount > 0 ? `${subjectChanges.revChangeCount} changed vs rev ${previousSnapshot?.history.revisionNo}` : ''}${
                        subjectChanges.ocrEditCount === 0 && subjectChanges.revChangeCount === 0 ? 'Summary updated' : ''
                      }`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label="Close review modal"
                className="btn-motion p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-canvas)] cursor-pointer disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Identity Summary */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--color-ink-secondary)]">Student identity</p>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm border-b border-[var(--color-line)] pb-4">
                  <div>
                    <dt className="text-[11px] text-[var(--color-ink-muted)]">Official name</dt>
                    <dd className="font-medium text-[var(--color-ink)]">{roster.officialName}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[var(--color-ink-muted)]">Register number</dt>
                    <dd className="font-mono tabular-nums text-[var(--color-ink)]">{roster.registerNumberText}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] text-[var(--color-ink-muted)]">College email</dt>
                    <dd className="text-xs font-mono text-[var(--color-ink-secondary)] break-all">
                      {roster.collegeEmailLowercase}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Academic Summary (GPA / CGPA) */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--color-ink-secondary)]">GPA &amp; CGPA</p>
                <div className="grid grid-cols-2 gap-4 border-b border-[var(--color-line)] pb-4">
                  <div className="space-y-0.5">
                    <p className="text-[11px] text-[var(--color-ink-muted)]">Semester {semester} GPA</p>
                    <p className="text-xl font-mono font-semibold tabular-nums text-[var(--color-ink)]">
                      {gpaNormalized || '—'}
                    </p>
                    {isPendingAcademicCode(gpaNormalized) && (
                      <p className="text-[11px] text-[var(--color-warn)]">Marked pending / not announced</p>
                    )}
                    {gpaChangedVsOcr && (
                      <p className="text-[11px] font-mono text-[var(--color-accent)]">
                        OCR: {extractedGpa} → {gpaNormalized}
                      </p>
                    )}
                    {gpaChangedVsPrev && (
                      <p className="text-[11px] font-mono text-[var(--color-accent)]">
                        Rev {previousSnapshot?.history.revisionNo}: {prevGpa} → {gpaNormalized}
                      </p>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-[11px] text-[var(--color-ink-muted)]">Overall CGPA</p>
                    <p className="text-xl font-mono font-semibold tabular-nums text-[var(--color-ink)]">
                      {cgpaNormalized || '—'}
                    </p>
                    {isPendingAcademicCode(cgpaNormalized) && (
                      <p className="text-[11px] text-[var(--color-warn)]">Marked pending / not announced</p>
                    )}
                    {cgpaChangedVsPrev && (
                      <p className="text-[11px] font-mono text-[var(--color-accent)]">
                        Rev {previousSnapshot?.history.revisionNo}: {prevCgpa} → {cgpaNormalized}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Subjects List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--color-ink-secondary)]">
                    Subjects ({subjects.length})
                  </p>
                  <p className="text-[11px] font-mono text-[var(--color-ink-muted)] tabular-nums">
                    {subjectChanges.ocrEditCount > 0 || subjectChanges.revChangeCount > 0
                      ? `${subjectChanges.ocrEditCount + subjectChanges.revChangeCount} row change(s) highlighted`
                      : 'Verify every grade before saving'}
                  </p>
                </div>

                <div className="divide-y divide-[var(--color-line)] border-t border-b border-[var(--color-line)]">
                  {subjectChanges.details.map(({ row, editedVsOcr, changedVsPrev, notes, hasWarning }) => (
                    <div
                      key={row.courseCode}
                      className={`py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 ${
                        editedVsOcr || changedVsPrev ? 'bg-[var(--color-accent-soft)]/50 -mx-2 px-2 rounded-md' : ''
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm text-[var(--color-ink)] leading-snug">
                          <span className="font-mono text-[11px] text-[var(--color-ink-muted)] mr-2 tabular-nums">
                            {row.courseCode}
                          </span>
                          <span className="font-medium">{row.courseName}</span>
                        </p>
                        {notes.length > 0 && (
                          <p className="text-[11px] font-mono text-[var(--color-accent)]">
                            {notes.join(' · ')}
                          </p>
                        )}
                        {hasWarning && (
                          <p className="text-[11px] text-[var(--color-warn)] inline-flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>Flagged during scan — confirm visually</span>
                          </p>
                        )}
                      </div>
                      <p className="text-xs font-mono font-semibold tabular-nums text-[var(--color-ink)] shrink-0 sm:text-right">
                        {formatSubjectOutcome(row)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[var(--color-ok)] shrink-0 mt-0.5" />
                <span>
                  Once confirmed, this Semester {semester} entry is saved to the class tracker. You can still return and edit before the deadline if needed.
                </span>
              </p>
            </div>

            {/* Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-[var(--color-line)] bg-[var(--color-canvas)]/95 pb-safe flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="btn-motion px-4 py-2.5 min-h-[44px] text-sm font-medium text-[var(--color-ink-secondary)] border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] hover:text-[var(--color-ink)] rounded-xl cursor-pointer disabled:opacity-45"
              >
                Back to edit
              </button>
              <SpringButton
                type="button"
                disabled={submitting}
                onClick={onConfirm}
                className="btn-gold inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-semibold rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {submitting
                    ? 'Saving entry…'
                    : previousSnapshot
                      ? `Confirm & submit rev ${nextRevisionNo}`
                      : 'Confirm & submit'}
                </span>
              </SpringButton>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
