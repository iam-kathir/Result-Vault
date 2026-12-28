import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Printer, X } from 'lucide-react';
import { OFFICIAL_BATCH_LABEL } from '../../data/officialBatchRoster';
import { RESULT_STATUS_LABELS } from '../../data/specConstants';
import { ClassAnalyticsSummary } from '../../lib/adminAnalytics';
import { formatUtcInTimezone } from '../../lib/validation';
import {
  DerivedFinalResultRow,
  SemesterCode,
  SubmissionHistoryRecord,
  SubjectResultRecord,
  SemesterSummaryRecord,
} from '../../types/domain';
import { LUXURY_SPRING } from '../MotionPrimitives';

export type PrintableReportTarget =
  | { kind: 'class' }
  | { kind: 'student'; row: DerivedFinalResultRow };

interface Props {
  target: PrintableReportTarget | null;
  onClose: () => void;
  semesterFilter: SemesterCode | 'ALL';
  analytics: ClassAnalyticsSummary;
  derivedRows: DerivedFinalResultRow[];
  allHistory: SubmissionHistoryRecord[];
  allSummaries: SemesterSummaryRecord[];
  allResults: SubjectResultRecord[];
  displayTimezone: string;
}

export function PrintableReportModal({
  target,
  onClose,
  semesterFilter,
  analytics,
  derivedRows,
  allHistory,
  allSummaries,
  allResults,
  displayTimezone,
}: Props) {
  const [includeFullLedger, setIncludeFullLedger] = useState<boolean>(true);
  const [includeStudentHistory, setIncludeStudentHistory] = useState<boolean>(true);

  const generatedLabel = formatUtcInTimezone(new Date(), displayTimezone);
  const scopeTitle = semesterFilter === 'ALL' ? 'All Semesters (I–X)' : `Semester ${semesterFilter}`;

  const handlePrint = () => {
    window.print();
  };

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          key="modal-print-report"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="print-modal-root fixed inset-0 z-50 bg-black/78 backdrop-blur-sm overflow-y-auto p-4 sm:p-8"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={LUXURY_SPRING}
            className="mx-auto max-w-4xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Non-printing toolbar */}
            <div className="no-print luxury-card-elevated rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-[var(--color-ink)]">
                  {target.kind === 'class' ? 'Class Summary Print Preview' : 'Individual Student Report Preview'}
                </p>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  Formatted on clean white paper for printing or Save as PDF.
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                {target.kind === 'class' ? (
                  <label className="flex items-center gap-1.5 text-xs text-[var(--color-ink-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeFullLedger}
                      onChange={(e) => setIncludeFullLedger(e.target.checked)}
                      className="accent-[var(--color-accent)]"
                    />
                    <span>Include full roster ledger</span>
                  </label>
                ) : (
                  <label className="flex items-center gap-1.5 text-xs text-[var(--color-ink-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeStudentHistory}
                      onChange={(e) => setIncludeStudentHistory(e.target.checked)}
                      className="accent-[var(--color-accent)]"
                    />
                    <span>Include revision history</span>
                  </label>
                )}
                <button
                  type="button"
                  onClick={handlePrint}
                  className="btn-motion btn-gold px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-motion p-2 rounded-lg text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                  aria-label="Close print preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Light-paper Printable Sheet */}
            <article
              id="printable-report-sheet"
              className="bg-white text-neutral-900 rounded-xl shadow-2xl p-8 sm:p-10 space-y-6 font-sans"
            >
              {target.kind === 'class' ? (
                <>
                  <header className="border-b-2 border-neutral-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-neutral-500">
                        Result Vault · Academic Compilation
                      </p>
                      <h1 className="font-display text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1">
                        {OFFICIAL_BATCH_LABEL}
                      </h1>
                      <p className="text-sm text-neutral-600">{scopeTitle} — Class Summary Report</p>
                    </div>
                    <div className="text-left sm:text-right text-xs font-mono text-neutral-600">
                      <p>Generated</p>
                      <p className="font-semibold text-neutral-900">{generatedLabel}</p>
                    </div>
                  </header>

                  {/* KPI Row */}
                  <section className="grid grid-cols-2 sm:grid-cols-4 border border-neutral-300 divide-y sm:divide-y-0 sm:divide-x divide-neutral-300">
                    {[
                      { label: 'Submitted', value: `${analytics.submittedActive} / ${analytics.expectedActive}` },
                      { label: 'Completion', value: `${analytics.completionPct.toFixed(1)}%` },
                      { label: 'Average GPA', value: analytics.averageGpa !== null ? analytics.averageGpa.toFixed(2) : '—' },
                      { label: 'Highest GPA', value: analytics.highestGpa !== null ? analytics.highestGpa.toFixed(2) : '—' },
                    ].map((kpi) => (
                      <div key={kpi.label} className="p-3.5">
                        <p className="text-[11px] text-neutral-500">{kpi.label}</p>
                        <p className="font-mono text-xl font-semibold tabular-nums text-neutral-900 mt-0.5">
                          {kpi.value}
                        </p>
                      </div>
                    ))}
                  </section>

                  {/* GPA Bands + Top Performers */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <section className="space-y-2">
                      <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                        GPA Distribution Bands
                      </h2>
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-neutral-200 text-neutral-500">
                            <th className="py-1.5 text-left font-medium">Band</th>
                            <th className="py-1.5 text-right font-medium">Students</th>
                            <th className="py-1.5 text-right font-medium">Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200 font-mono tabular-nums">
                          {analytics.gpaBands.map((b) => (
                            <tr key={b.id}>
                              <td className="py-1.5 text-neutral-800">{b.label}</td>
                              <td className="py-1.5 text-right font-semibold">{b.count}</td>
                              <td className="py-1.5 text-right text-neutral-600">{b.pct.toFixed(1)}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </section>

                    <section className="space-y-2">
                      <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                        Top Performers
                      </h2>
                      {analytics.topPerformers.length === 0 ? (
                        <p className="text-xs text-neutral-500">No scored submissions available yet.</p>
                      ) : (
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-neutral-200 text-neutral-500">
                              <th className="py-1.5 text-left font-medium w-10">#</th>
                              <th className="py-1.5 text-left font-medium">Name</th>
                              <th className="py-1.5 text-right font-medium">GPA</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200">
                            {analytics.topPerformers.slice(0, 10).map((t) => (
                              <tr key={`${t.row.roster.registerNumberText}__${t.row.semester || 'N'}`}>
                                <td className="py-1.5 font-mono tabular-nums text-neutral-500">{t.rank}</td>
                                <td className="py-1.5 text-neutral-900">
                                  {t.row.roster.officialName}
                                  <span className="ml-1.5 font-mono text-[10px] text-neutral-500">
                                    {t.row.roster.registerNumberText.slice(-4)}
                                  </span>
                                </td>
                                <td className="py-1.5 font-mono tabular-nums text-right font-semibold">
                                  {t.gpa.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </section>
                  </div>

                  {/* Timeline Summary */}
                  {analytics.timeline.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                        Submission Timeline Progress
                      </h2>
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-neutral-200 text-neutral-500">
                            <th className="py-1.5 text-left font-medium">Date</th>
                            <th className="py-1.5 text-right font-medium">Submitted that day</th>
                            <th className="py-1.5 text-right font-medium">Cumulative total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200 font-mono tabular-nums">
                          {analytics.timeline.map((pt) => (
                            <tr key={pt.dateKey}>
                              <td className="py-1.5">{pt.label}</td>
                              <td className="py-1.5 text-right">+{pt.dailyCount}</td>
                              <td className="py-1.5 text-right font-semibold">{pt.cumulativeCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </section>
                  )}

                  {/* Full Ledger */}
                  {includeFullLedger && (
                    <section className="space-y-2 pt-2">
                      <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                        Class Results Ledger ({derivedRows.length})
                      </h2>
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="border-b border-neutral-300 text-neutral-600">
                            <th className="py-1.5 pr-2 text-left font-medium">Register No.</th>
                            <th className="py-1.5 pr-2 text-left font-medium">Name</th>
                            <th className="py-1.5 pr-2 text-left font-medium">Status</th>
                            <th className="py-1.5 pr-2 text-left font-medium">Sem</th>
                            <th className="py-1.5 pr-2 text-right font-medium">GPA</th>
                            <th className="py-1.5 text-right font-medium">CGPA</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200">
                          {derivedRows.map((row) => (
                            <tr key={`${row.roster.registerNumberText}__${row.semester || 'N'}`} className="print-keep-together">
                              <td className="py-1.5 pr-2 font-mono tabular-nums">{row.roster.registerNumberText}</td>
                              <td className="py-1.5 pr-2">{row.roster.officialName}</td>
                              <td className="py-1.5 pr-2">
                                {row.submissionStateLabel === 'SUBMITTED'
                                  ? 'Submitted'
                                  : row.submissionStateLabel === 'PENDING_REVIEW'
                                    ? 'Pending Review'
                                    : 'Not Submitted'}
                              </td>
                              <td className="py-1.5 pr-2 font-mono">{row.summary?.semester || row.semester || '—'}</td>
                              <td className="py-1.5 pr-2 font-mono tabular-nums text-right font-semibold">
                                {row.summary?.semesterIiiGpa || '—'}
                              </td>
                              <td className="py-1.5 font-mono tabular-nums text-right">
                                {row.summary?.cgpaUpToSemesterIii || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </section>
                  )}

                  <footer className="pt-4 border-t border-neutral-300 flex items-center justify-between text-[11px] text-neutral-500">
                    <span>Provisional student-verified marks compilation · Result Vault</span>
                    <span>Total pending: {analytics.notSubmittedActive}</span>
                  </footer>
                </>
              ) : (
                (() => {
                  const row = target.row;
                  const studentHistory = allHistory
                    .filter((h) => h.registerNumberText === row.roster.registerNumberText)
                    .sort((a, b) => b.revisionNo - a.revisionNo);
                  const activeSubId = row.latest?.submissionId || null;
                  const subjects = activeSubId ? allResults.filter((r) => r.submissionId === activeSubId) : row.subjects;
                  const summary = activeSubId ? allSummaries.find((s) => s.submissionId === activeSubId) : row.summary;

                  return (
                    <>
                      <header className="border-b-2 border-neutral-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-neutral-500">
                            Individual Provisional Marksheet Summary
                          </p>
                          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1">
                            {row.roster.officialName}
                          </h1>
                          <p className="font-mono text-xs text-neutral-600 tabular-nums mt-0.5">
                            {row.roster.registerNumberText} · {row.roster.collegeEmailLowercase}
                          </p>
                        </div>
                        <div className="text-left sm:text-right text-xs font-mono text-neutral-600">
                          <p>Printed</p>
                          <p className="font-semibold text-neutral-900">{generatedLabel}</p>
                        </div>
                      </header>

                      <section className="grid grid-cols-2 sm:grid-cols-4 border border-neutral-300 divide-y sm:divide-y-0 sm:divide-x divide-neutral-300">
                        <div className="p-3.5">
                          <p className="text-[11px] text-neutral-500">Semester</p>
                          <p className="font-mono text-lg font-semibold">{summary?.semester || row.semester || '—'}</p>
                        </div>
                        <div className="p-3.5">
                          <p className="text-[11px] text-neutral-500">Semester GPA</p>
                          <p className="font-mono text-lg font-semibold tabular-nums">{summary?.semesterIiiGpa || '—'}</p>
                        </div>
                        <div className="p-3.5">
                          <p className="text-[11px] text-neutral-500">Cumulative CGPA</p>
                          <p className="font-mono text-lg font-semibold tabular-nums">{summary?.cgpaUpToSemesterIii || '—'}</p>
                        </div>
                        <div className="p-3.5">
                          <p className="text-[11px] text-neutral-500">Latest Revision</p>
                          <p className="font-mono text-lg font-semibold tabular-nums">
                            {row.latest ? `r${row.latest.revisionNo}` : 'None'}
                          </p>
                        </div>
                      </section>

                      {!row.latest ? (
                        <p className="text-sm text-neutral-600 py-6">
                          No committed submission has been recorded for this student yet.
                        </p>
                      ) : (
                        <>
                          <section className="space-y-2">
                            <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                              Verified Subject Results
                            </h2>
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr className="border-b border-neutral-300 text-neutral-600">
                                  <th className="py-1.5 pr-2 text-left font-medium">Code</th>
                                  <th className="py-1.5 pr-2 text-left font-medium">Course Name</th>
                                  <th className="py-1.5 pr-2 text-left font-medium">Status</th>
                                  <th className="py-1.5 pr-2 text-center font-medium">Grade</th>
                                  <th className="py-1.5 pr-2 text-right font-medium">GP</th>
                                  <th className="py-1.5 text-left font-medium">Review</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-neutral-200">
                                {subjects.map((s) => (
                                  <tr key={s.courseCode} className="print-keep-together">
                                    <td className="py-1.5 pr-2 font-mono font-semibold">{s.courseCode}</td>
                                    <td className="py-1.5 pr-2">{s.courseNameSnapshot}</td>
                                    <td className="py-1.5 pr-2">
                                      {RESULT_STATUS_LABELS[s.resultStatus] || s.resultStatus}
                                    </td>
                                    <td className="py-1.5 pr-2 font-mono font-semibold text-center">
                                      {s.verifiedGrade || '—'}
                                    </td>
                                    <td className="py-1.5 pr-2 font-mono tabular-nums text-right">
                                      {s.verifiedGradePoint || '—'}
                                    </td>
                                    <td className="py-1.5 font-mono text-[11px] text-neutral-600">
                                      {s.reviewState}
                                      {s.ocrGrade && s.ocrGrade !== s.verifiedGrade ? ` (OCR: ${s.ocrGrade})` : ''}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </section>

                          {includeStudentHistory && studentHistory.length > 0 && (
                            <section className="space-y-2 pt-2">
                              <h2 className="text-sm font-semibold text-neutral-900 border-b border-neutral-300 pb-1">
                                Revision History ({studentHistory.length})
                              </h2>
                              <table className="w-full text-[11px] border-collapse font-mono">
                                <thead>
                                  <tr className="border-b border-neutral-200 text-neutral-500">
                                    <th className="py-1 text-left font-medium">Rev</th>
                                    <th className="py-1 text-left font-medium">Sem</th>
                                    <th className="py-1 text-left font-medium">Type</th>
                                    <th className="py-1 text-left font-medium">State</th>
                                    <th className="py-1 text-right font-medium">Committed</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-200">
                                  {studentHistory.map((h) => {
                                    const semLabel =
                                      allSummaries.find((s) => s.submissionId === h.submissionId)?.semester ||
                                      h.semester ||
                                      '—';
                                    return (
                                      <tr key={h.submissionId}>
                                        <td className="py-1">r{h.revisionNo}</td>
                                        <td className="py-1">{semLabel}</td>
                                        <td className="py-1">{h.submissionType}</td>
                                        <td className="py-1">{h.submissionState}</td>
                                        <td className="py-1 text-right tabular-nums">
                                          {formatUtcInTimezone(h.committedAtUtc || h.createdAtUtc, displayTimezone)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </section>
                          )}
                        </>
                      )}

                      <footer className="pt-6 border-t border-neutral-300 flex items-center justify-between text-[11px] text-neutral-500">
                        <span>{OFFICIAL_BATCH_LABEL} · Provisional record</span>
                        <span>Verified by: _______________________</span>
                      </footer>
                    </>
                  );
                })()
              )}
            </article>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
