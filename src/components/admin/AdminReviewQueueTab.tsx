import { useMemo, useState } from 'react';
import { CheckCircle2, Pencil, Search } from 'lucide-react';
import { updateUnmatchedDisposition } from '../../lib/firestoreService';
import {
  DerivedFinalResultRow,
  OcrAuditRecord,
  UnmatchedCourseRecord,
  UnmatchedDisposition,
} from '../../types/domain';
import { SlidingTabs } from '../MotionPrimitives';

type QueueView = 'unmatched' | 'ocr';
type UnmatchedFilter = 'needs_action' | 'all' | 'STUDENT_REVIEWED';

interface Props {
  loading: boolean;
  canCorrect: boolean;
  unmatched: UnmatchedCourseRecord[];
  audits: OcrAuditRecord[];
  derivedRows: DerivedFinalResultRow[];
  includeSynthetic: boolean;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onRefresh: () => Promise<void>;
  onOpenSubjectEditor: (row: DerivedFinalResultRow) => void;
}

export function AdminReviewQueueTab({
  loading,
  canCorrect,
  unmatched,
  audits,
  derivedRows,
  includeSynthetic,
  onNotify,
  onRefresh,
  onOpenSubjectEditor,
}: Props) {
  const [view, setView] = useState<QueueView>('unmatched');
  const [unmatchedFilter, setUnmatchedFilter] = useState<UnmatchedFilter>('needs_action');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const latestRowByReg = useMemo(() => {
    const map = new Map<string, DerivedFinalResultRow>();
    for (const r of derivedRows) {
      if (r.submissionStateLabel === 'SUBMITTED') {
        const prev = map.get(r.roster.registerNumberText);
        if (!prev || (r.latest?.revisionNo || 0) > (prev.latest?.revisionNo || 0)) {
          map.set(r.roster.registerNumberText, r);
        }
      }
    }
    return map;
  }, [derivedRows]);

  // Only show unmatched items belonging to latest committed submissions
  const latestSubIds = useMemo(
    () => new Set(derivedRows.filter((r) => r.latest).map((r) => r.latest!.submissionId)),
    [derivedRows]
  );

  const scopedUnmatched = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unmatched
      .filter((u) => (includeSynthetic ? true : !u.isSyntheticSample))
      .filter((u) => latestSubIds.has(u.submissionId))
      .filter((u) => {
        if (unmatchedFilter === 'needs_action') return u.disposition !== 'STUDENT_REVIEWED';
        if (unmatchedFilter === 'STUDENT_REVIEWED') return u.disposition === 'STUDENT_REVIEWED';
        return true;
      })
      .filter((u) => {
        if (!q) return true;
        const name = latestRowByReg.get(u.registerNumberText)?.roster.officialName || '';
        return (
          u.registerNumberText.toLowerCase().includes(q) ||
          name.toLowerCase().includes(q) ||
          u.rawCourseCode.toLowerCase().includes(q) ||
          u.rawCourseName.toLowerCase().includes(q)
        );
      });
  }, [unmatched, includeSynthetic, latestSubIds, unmatchedFilter, searchQuery, latestRowByReg]);

  const scopedOcr = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return audits
      .filter((a) => (includeSynthetic ? true : !a.isSyntheticSample))
      .filter((a) => latestSubIds.has(a.submissionId))
      .filter((a) => a.wasCorrected || a.reviewState === 'CORRECTED' || a.reviewState === 'LOW_CONFIDENCE')
      .filter((a) => {
        if (!q) return true;
        const name = latestRowByReg.get(a.registerNumberText)?.roster.officialName || '';
        return (
          a.registerNumberText.toLowerCase().includes(q) ||
          name.toLowerCase().includes(q) ||
          a.fieldKey.toLowerCase().includes(q) ||
          a.finalVerifiedValue.toLowerCase().includes(q)
        );
      });
  }, [audits, includeSynthetic, latestSubIds, searchQuery, latestRowByReg]);

  const handleDispositionChange = async (item: UnmatchedCourseRecord, next: UnmatchedDisposition) => {
    const docKey = item.docId || item.submissionId;
    setBusyId(docKey);
    try {
      await updateUnmatchedDisposition(item.submissionId, docKey, next);
      onNotify('ok', `Updated ${item.rawCourseCode} to ${next.replace('_', ' ')}.`);
      await onRefresh();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to update unmatched disposition.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div key="tab-review" className="animate-panel-swap space-y-6">
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="p-5 border-b border-[var(--color-line)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
              Review Queue
            </h2>
            <p className="text-xs text-[var(--color-ink-secondary)]">
              Triage extra or mistyped unmatched courses, spot OCR edits, and jump directly to a student’s subject editor.
            </p>
          </div>
          <SlidingTabs<QueueView>
            ariaLabel="Switch review queue view"
            value={view}
            onChange={setView}
            items={[
              { id: 'unmatched', label: `Unmatched (${scopedUnmatched.length})` },
              { id: 'ocr', label: `OCR Edits (${scopedOcr.length})` },
            ]}
          />
        </div>

        <div className="p-4 border-b border-[var(--color-line)] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-4 w-4 text-[var(--color-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student, course code, field…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[38px] pl-9 pr-3 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-sm text-[var(--color-ink)]"
            />
          </div>

          {view === 'unmatched' && (
            <SlidingTabs<UnmatchedFilter>
              ariaLabel="Filter unmatched disposition"
              value={unmatchedFilter}
              onChange={setUnmatchedFilter}
              items={[
                { id: 'needs_action', label: 'Needs review' },
                { id: 'STUDENT_REVIEWED', label: 'Reviewed' },
                { id: 'all', label: 'All' },
              ]}
            />
          )}
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 rounded-lg skeleton-obsidian" />
            ))}
          </div>
        ) : view === 'unmatched' ? (
          scopedUnmatched.length === 0 ? (
            <div className="p-12 text-center space-y-1.5">
              <CheckCircle2 className="h-6 w-6 text-[var(--color-ok)] mx-auto" />
              <p className="text-sm font-semibold text-[var(--color-ink)]">No unmatched courses in this view</p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Extra, elective, or duplicate unmatched rows appear here automatically when students submit.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-[var(--color-ink-muted)]">
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Raw Course</th>
                    <th className="px-4 py-3 font-medium">Grade / GP</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {scopedUnmatched.map((item, idx) => {
                    const row = latestRowByReg.get(item.registerNumberText);
                    const key = item.docId || `${item.submissionId}-${idx}`;
                    return (
                      <tr key={key} className="row-motion hover:bg-[var(--color-surface-subtle)]/60">
                        <td className="px-4 py-3">
                          <p className="font-medium text-[var(--color-ink)]">{row?.roster.officialName || item.registerNumberText}</p>
                          <p className="font-mono text-[11px] text-[var(--color-ink-muted)] tabular-nums">{item.registerNumberText}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-[var(--color-warn)]">{item.rawCourseCode}</p>
                          <p className="text-[var(--color-ink-secondary)]">{item.rawCourseName || 'No course title'}</p>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[var(--color-ink)]">
                          {item.rawGrade || '—'} / {item.rawGradePoint || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            disabled={!canCorrect || busyId === key}
                            value={item.disposition}
                            onChange={(e) => void handleDispositionChange(item, e.target.value as UnmatchedDisposition)}
                            className="min-h-[32px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-2 text-xs font-mono text-[var(--color-ink)] disabled:opacity-60 cursor-pointer"
                          >
                            <option value="ADMIN_REVIEW">ADMIN_REVIEW</option>
                            <option value="UNRESOLVED">UNRESOLVED</option>
                            <option value="STUDENT_REVIEWED">STUDENT_REVIEWED</option>
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {row && (
                            <button
                              type="button"
                              onClick={() => onOpenSubjectEditor(row)}
                              className="btn-motion px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit subjects</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : scopedOcr.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <CheckCircle2 className="h-6 w-6 text-[var(--color-ok)] mx-auto" />
            <p className="text-sm font-semibold text-[var(--color-ink)]">No OCR edits or low-confidence fields</p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Fields changed from extracted OCR values will be summarized here for verification.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-[var(--color-ink-muted)]">
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Field</th>
                  <th className="px-4 py-3 font-medium">OCR → Verified</th>
                  <th className="px-4 py-3 font-medium">Review</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {scopedOcr.map((a, idx) => {
                  const row = latestRowByReg.get(a.registerNumberText);
                  return (
                    <tr key={`${a.submissionId}-${a.fieldKey}-${idx}`} className="row-motion hover:bg-[var(--color-surface-subtle)]/60">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[var(--color-ink)]">{row?.roster.officialName || a.registerNumberText}</p>
                        <p className="font-mono text-[11px] text-[var(--color-ink-muted)] tabular-nums">{a.registerNumberText}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--color-ink)]">{a.fieldKey}</td>
                      <td className="px-4 py-3 font-mono">
                        <span className="text-[var(--color-ink-muted)] line-through">{a.originalOcrValue || '—'}</span>
                        <span className="mx-1.5 text-[var(--color-ink-muted)]">→</span>
                        <strong className="text-[var(--color-ok)]">{a.finalVerifiedValue || '—'}</strong>
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--color-warn)]">{a.reviewState}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {row && (
                          <button
                            type="button"
                            onClick={() => onOpenSubjectEditor(row)}
                            className="btn-motion px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>Inspect</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
