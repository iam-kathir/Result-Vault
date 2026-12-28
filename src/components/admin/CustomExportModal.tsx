import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, FileSpreadsheet, X } from 'lucide-react';
import { CustomExportColumnGroups, exportCustomDataset } from '../../lib/exportService';
import { DerivedFinalResultRow, SemesterCode, SubjectMasterRecord } from '../../types/domain';
import { LUXURY_SPRING } from '../MotionPrimitives';

type ExportScope = 'filtered' | 'semester' | 'all';

interface Props {
  open: boolean;
  onClose: () => void;
  semesterFilter: SemesterCode | 'ALL';
  filteredRows: DerivedFinalResultRow[];
  semesterRows: DerivedFinalResultRow[];
  allRows: DerivedFinalResultRow[];
  subjectMaster: SubjectMasterRecord[];
  defaultIncludeSynthetic: boolean;
  onExported: (summaryText: string) => void;
}

export function CustomExportModal({
  open,
  onClose,
  semesterFilter,
  filteredRows,
  semesterRows,
  allRows,
  subjectMaster,
  defaultIncludeSynthetic,
  onExported,
}: Props) {
  const [scope, setScope] = useState<ExportScope>('filtered');
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');
  const [includeSynthetic, setIncludeSynthetic] = useState<boolean>(defaultIncludeSynthetic);

  useEffect(() => {
    if (open) {
      setIncludeSynthetic(defaultIncludeSynthetic);
    }
  }, [open, defaultIncludeSynthetic]);
  const [columns, setColumns] = useState<CustomExportColumnGroups>({
    identity: true,
    statusAndMeta: true,
    gpa: true,
    reviewFlags: true,
    subjects: true,
  });

  const activeSubjectCount = useMemo(
    () => subjectMaster.filter((s) => s.activeForCollection).length,
    [subjectMaster]
  );

  const selectedRows = useMemo(() => {
    const base = scope === 'filtered' ? filteredRows : scope === 'semester' ? semesterRows : allRows;
    return includeSynthetic ? base : base.filter((r) => !r.roster.isSyntheticSample);
  }, [scope, filteredRows, semesterRows, allRows, includeSynthetic]);

  const estimatedCols = useMemo(() => {
    let total = 0;
    if (columns.identity) total += 3;
    if (columns.statusAndMeta) total += 6;
    if (columns.gpa) total += 2;
    if (columns.reviewFlags) total += 4;
    if (columns.subjects) total += activeSubjectCount * 3;
    return total;
  }, [columns, activeSubjectCount]);

  const toggleGroup = (key: keyof CustomExportColumnGroups) => {
    setColumns((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDownload = () => {
    if (estimatedCols === 0 || selectedRows.length === 0) return;
    const scopeLabel =
      scope === 'filtered'
        ? 'filtered'
        : scope === 'semester'
          ? semesterFilter === 'ALL'
            ? 'all_semesters'
            : `sem_${semesterFilter}`
          : 'all_semesters';
    const result = exportCustomDataset({
      format,
      scopeLabel,
      columns,
      includeSynthetic,
      rows: selectedRows,
      subjectMaster,
    });
    onExported(
      `Exported ${result.rowCount} row(s) × ${result.colCount} column(s) as .${format.toUpperCase()}.`
    );
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal-custom-export"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={LUXURY_SPRING}
            className="luxury-card-elevated w-full max-w-lg rounded-2xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
                  Custom export builder
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  Select exactly which rows and column groups to download as plain text.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                aria-label="Close export modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scope */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--color-ink-secondary)]">Row scope</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'filtered' as const, label: 'Current filtered', count: filteredRows.length },
                  {
                    id: 'semester' as const,
                    label: semesterFilter === 'ALL' ? 'Current view' : `Semester ${semesterFilter}`,
                    count: semesterRows.length,
                  },
                  { id: 'all' as const, label: 'All (I–X)', count: allRows.length },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScope(opt.id)}
                    className={`btn-motion px-3 py-2.5 rounded-xl border text-left cursor-pointer ${
                      scope === opt.id
                        ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'border-[var(--color-line)] bg-[var(--color-canvas)]/60 text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <p className="text-xs font-medium">{opt.label}</p>
                    <p className="font-mono text-[11px] tabular-nums opacity-80">{opt.count} rows</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Format */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--color-ink-secondary)]">File format</p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'xlsx' as const, label: 'Excel (.xlsx)', icon: <FileSpreadsheet className="h-3.5 w-3.5" /> },
                  { id: 'csv' as const, label: 'CSV (.csv)', icon: <Download className="h-3.5 w-3.5" /> },
                ].map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setFormat(fmt.id)}
                    className={`btn-motion px-3 py-2.5 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                      format === fmt.id
                        ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'border-[var(--color-line)] bg-[var(--color-canvas)]/60 text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    {fmt.icon}
                    <span>{fmt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Column groups */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--color-ink-secondary)]">Columns to include</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {[
                  { key: 'identity' as const, label: 'Identity', sub: 'Reg No, Name, Email (3)' },
                  { key: 'statusAndMeta' as const, label: 'Status & timestamps', sub: 'Sem, State, Rev, Time (6)' },
                  { key: 'gpa' as const, label: 'GPA & CGPA', sub: 'Semester GPA & CGPA (2)' },
                  { key: 'reviewFlags' as const, label: 'Review flags', sub: 'Edits, Low conf, U (4)' },
                  {
                    key: 'subjects' as const,
                    label: 'Subject-by-subject grades',
                    sub: `${activeSubjectCount} active courses (${activeSubjectCount * 3})`,
                  },
                ].map((grp) => (
                  <label
                    key={grp.key}
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/50 px-3 py-2.5 cursor-pointer hover:border-[var(--color-line-strong)]"
                  >
                    <input
                      type="checkbox"
                      checked={columns[grp.key]}
                      onChange={() => toggleGroup(grp.key)}
                      className="mt-0.5 accent-[var(--color-accent)]"
                    />
                    <div>
                      <p className="font-medium text-[var(--color-ink)]">{grp.label}</p>
                      <p className="text-[11px] font-mono tabular-nums text-[var(--color-ink-muted)]">{grp.sub}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--color-ink-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={includeSynthetic}
                onChange={(e) => setIncludeSynthetic(e.target.checked)}
                className="accent-[var(--color-accent)]"
              />
              <span>Include synthetic sample test rows (excluded by default)</span>
            </label>

            {/* Footer */}
            <div className="pt-3 border-t border-[var(--color-line)] flex items-center justify-between gap-3">
              <p className="text-xs font-mono tabular-nums text-[var(--color-ink-secondary)]">
                Preview: <strong className="text-[var(--color-ink)]">{selectedRows.length}</strong> rows ×{' '}
                <strong className="text-[var(--color-ink)]">{estimatedCols}</strong> cols
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedRows.length === 0 || estimatedCols === 0}
                  onClick={handleDownload}
                  className="btn-motion btn-gold px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download .{format}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
