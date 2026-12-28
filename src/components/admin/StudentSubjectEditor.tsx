import { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { AlertTriangle, CheckCircle2, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { APPROVED_GRADES, RESULT_STATUS_LABELS } from '../../data/specConstants';
import { detectDuplicatesInStudentRow } from '../../lib/adminInsights';
import { createAdminMultiSubjectRevision } from '../../lib/firestoreService';
import { parseAcademicDecimal, parseAcademicSummaryValue } from '../../lib/validation';
import {
  DerivedFinalResultRow,
  ResultStatus,
  SubjectMasterRecord,
  SubjectResultRecord,
} from '../../types/domain';

interface DraftRow {
  localId: string;
  originalCode: string | null;
  courseCode: string;
  courseNameSnapshot: string;
  resultStatus: ResultStatus;
  officialStatusCode: string;
  verifiedGrade: string;
  verifiedGradePoint: string;
  ocrGrade: string;
  ocrGradePoint: string;
  extractionMethod: SubjectResultRecord['extractionMethod'];
  removed: boolean;
  isNew: boolean;
}

interface Props {
  row: DerivedFinalResultRow;
  subjectMaster: SubjectMasterRecord[];
  adminUser: User;
  onCommitted: (newSubmissionId: string, revisionNo: number, summary: string) => Promise<void>;
  onError: (msg: string) => void;
}

const ALL_STATUSES: ResultStatus[] = [
  'GRADED',
  'PRESENT',
  'ATTENDED',
  'NOT_ATTENDED',
  'ABSENT',
  'WITHDREW',
  'OTHER_OFFICIAL_STATUS',
];

function buildInitialDrafts(row: DerivedFinalResultRow): DraftRow[] {
  return row.subjects.map((s, idx) => ({
    localId: `orig-${s.courseCode}-${idx}`,
    originalCode: s.courseCode,
    courseCode: s.courseCode,
    courseNameSnapshot: s.courseNameSnapshot,
    resultStatus: s.resultStatus,
    officialStatusCode: s.officialStatusCode || '',
    verifiedGrade: s.verifiedGrade || '',
    verifiedGradePoint: s.verifiedGradePoint || '',
    ocrGrade: s.ocrGrade || '',
    ocrGradePoint: s.ocrGradePoint || '',
    extractionMethod: s.extractionMethod || 'MANUAL',
    removed: false,
    isNew: false,
  }));
}

export function StudentSubjectEditor({ row, subjectMaster, adminUser, onCommitted, onError }: Props) {
  const [drafts, setDrafts] = useState<DraftRow[]>(() => buildInitialDrafts(row));
  const [nextGpa, setNextGpa] = useState<string>(row.summary?.semesterIiiGpa || '');
  const [nextCgpa, setNextCgpa] = useState<string>(row.summary?.cgpaUpToSemesterIii || '');
  const [reason, setReason] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // Add subject inline form
  const [addCode, setAddCode] = useState<string>('');
  const [addName, setAddName] = useState<string>('');
  const [addStatus, setAddStatus] = useState<ResultStatus>('GRADED');
  const [addGrade, setAddGrade] = useState<string>('A');
  const [addGp, setAddGp] = useState<string>('');

  useEffect(() => {
    setDrafts(buildInitialDrafts(row));
    setNextGpa(row.summary?.semesterIiiGpa || '');
    setNextCgpa(row.summary?.cgpaUpToSemesterIii || '');
    setReason('');
  }, [row.latest?.submissionId, row.roster.registerNumberText, row.semester]);

  const duplicateHints = useMemo(() => detectDuplicatesInStudentRow(row), [row]);
  const duplicateCodeSet = useMemo(() => new Set(duplicateHints.map((d) => d.courseCode)), [duplicateHints]);

  // Detect live duplicates inside the editable draft
  const liveDuplicateCodes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of drafts) {
      if (d.removed) continue;
      const code = d.courseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!code) continue;
      counts.set(code, (counts.get(code) || 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, c]) => c > 1).map(([k]) => k));
  }, [drafts]);

  const changeSummary = useMemo(() => {
    const changes: string[] = [];
    const prevParts: string[] = [];
    const origByCode = new Map(row.subjects.map((s) => [s.courseCode, s]));

    if (nextGpa.trim() !== (row.summary?.semesterIiiGpa || '')) {
      prevParts.push(`GPA ${row.summary?.semesterIiiGpa || '—'}`);
      changes.push(`GPA → ${nextGpa.trim()}`);
    }
    if (nextCgpa.trim() !== (row.summary?.cgpaUpToSemesterIii || '')) {
      prevParts.push(`CGPA ${row.summary?.cgpaUpToSemesterIii || '—'}`);
      changes.push(`CGPA → ${nextCgpa.trim()}`);
    }

    for (const d of drafts) {
      if (d.removed && !d.isNew) {
        prevParts.push(`${d.originalCode}`);
        changes.push(`Removed ${d.originalCode}`);
        continue;
      }
      if (d.removed && d.isNew) continue;
      const code = d.courseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (d.isNew) {
        changes.push(`Added ${code} (${d.verifiedGrade || d.resultStatus})`);
        continue;
      }
      const orig = d.originalCode ? origByCode.get(d.originalCode) : undefined;
      if (!orig) continue;
      const fields: string[] = [];
      if (code !== orig.courseCode) fields.push(`code→${code}`);
      if (d.courseNameSnapshot.trim() !== orig.courseNameSnapshot.trim()) fields.push('title');
      if (d.resultStatus !== orig.resultStatus) fields.push(`status→${d.resultStatus}`);
      if (d.verifiedGrade.trim().toUpperCase() !== orig.verifiedGrade.trim().toUpperCase()) {
        fields.push(`${orig.verifiedGrade || '—'}→${d.verifiedGrade.trim().toUpperCase() || '—'}`);
      }
      if (d.verifiedGradePoint.trim() !== orig.verifiedGradePoint.trim()) {
        fields.push(`GP ${orig.verifiedGradePoint || '—'}→${d.verifiedGradePoint.trim() || '—'}`);
      }
      if (fields.length > 0) {
        prevParts.push(`${orig.courseCode} (${orig.verifiedGrade || orig.resultStatus})`);
        changes.push(`Edited ${code}: ${fields.join(', ')}`);
      }
    }

    return {
      previousSummary: prevParts.join('; ') || `${row.subjects.length} subjects`,
      changeSummary: changes.join('; '),
      count: changes.length,
    };
  }, [drafts, nextGpa, nextCgpa, row.subjects, row.summary]);

  const updateRow = (localId: string, patch: Partial<DraftRow>) => {
    setDrafts((prev) => prev.map((d) => (d.localId === localId ? { ...d, ...patch } : d)));
  };

  const handleAddSubject = () => {
    const cleanCode = addCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{2,24}$/.test(cleanCode)) {
      onError('Enter a valid course code (2–24 letters or digits).');
      return;
    }
    const masterMatch = subjectMaster.find((m) => m.courseCode === cleanCode);
    setDrafts((prev) => [
      ...prev,
      {
        localId: `new-${cleanCode}-${Date.now()}`,
        originalCode: null,
        courseCode: cleanCode,
        courseNameSnapshot: (addName.trim() || masterMatch?.officialCourseName || cleanCode).slice(0, 160),
        resultStatus: addStatus,
        officialStatusCode: '',
        verifiedGrade: addStatus === 'GRADED' ? addGrade : '',
        verifiedGradePoint: addStatus === 'GRADED' ? addGp.trim() : '',
        ocrGrade: '',
        ocrGradePoint: '',
        extractionMethod: 'MANUAL',
        removed: false,
        isNew: true,
      },
    ]);
    setAddCode('');
    setAddName('');
    setAddGp('');
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!row.latest) return;

    if (changeSummary.count === 0) {
      onError('Make at least one edit, addition, or removal before committing a revision.');
      return;
    }
    if (liveDuplicateCodes.size > 0) {
      onError(`Remove or rename duplicate course code(s): ${[...liveDuplicateCodes].join(', ')}`);
      return;
    }
    const gpaCheck = parseAcademicSummaryValue(nextGpa.trim());
    if (!gpaCheck.valid) {
      onError(`Semester GPA: ${gpaCheck.error}`);
      return;
    }
    const cgpaCheck = parseAcademicSummaryValue(nextCgpa.trim());
    if (!cgpaCheck.valid) {
      onError(`Cumulative CGPA: ${cgpaCheck.error}`);
      return;
    }
    if (reason.trim().length < 4) {
      onError('Enter a clear audit reason (at least 4 characters).');
      return;
    }

    const kept = drafts.filter((d) => !d.removed);
    for (const d of kept) {
      if (d.verifiedGradePoint.trim()) {
        const gpCheck = parseAcademicDecimal(d.verifiedGradePoint.trim());
        if (!gpCheck.valid) {
          onError(`${d.courseCode} grade point: ${gpCheck.error}`);
          return;
        }
      }
    }

    setSaving(true);
    try {
      const receipt = await createAdminMultiSubjectRevision({
        row,
        nextGpa: gpaCheck.normalized,
        nextCgpa: cgpaCheck.normalized,
        nextSubjects: kept.map((d) => ({
          courseCode: d.courseCode,
          courseNameSnapshot: d.courseNameSnapshot,
          resultStatus: d.resultStatus,
          officialStatusCode: d.officialStatusCode,
          verifiedGrade: d.resultStatus === 'GRADED' ? d.verifiedGrade : '',
          verifiedGradePoint: d.resultStatus === 'GRADED' ? d.verifiedGradePoint : '',
          ocrGrade: d.ocrGrade,
          ocrGradePoint: d.ocrGradePoint,
          extractionMethod: d.extractionMethod,
          reviewState: d.isNew ? 'MANUAL_ENTRY' : 'CORRECTED',
        })),
        changeSummary: changeSummary.changeSummary,
        previousSummary: changeSummary.previousSummary,
        reason: reason.trim(),
        adminUser,
      });
      await onCommitted(receipt.submissionId, receipt.revisionNo, changeSummary.changeSummary);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not commit subject changes.');
    } finally {
      setSaving(false);
    }
  };

  if (!row.latest) {
    return (
      <p className="text-sm text-[var(--color-ink-secondary)]">
        This student has no committed submission yet. Once they submit, you can edit, add, or delete subjects here.
      </p>
    );
  }

  const currentRevNo = row.latest.revisionNo;
  const nextRevNo = currentRevNo + 1;

  return (
    <form onSubmit={(e) => void handleCommit(e)} className="space-y-5">
      {/* Duplicate Warning */}
      {duplicateHints.length > 0 && (
        <div className="rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] p-3.5 text-xs text-[var(--color-warn)] space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>Possible duplicate subject detected</span>
          </p>
          <ul className="space-y-0.5 pl-5 list-disc">
            {duplicateHints.map((h, i) => (
              <li key={i}>
                <span className="font-mono font-semibold">{h.courseCode}</span> — {h.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* GPA & CGPA */}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[var(--color-ink-muted)]">Semester GPA (or NA/NR/PENDING)</span>
          <input
            type="text"
            value={nextGpa}
            placeholder="0.00–10.00 or PENDING"
            onChange={(e) => setNextGpa(e.target.value)}
            className="w-full min-h-[38px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 font-mono text-xs text-[var(--color-ink)] tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[var(--color-ink-muted)]">Cumulative CGPA (or NA/NR/PENDING)</span>
          <input
            type="text"
            value={nextCgpa}
            placeholder="0.00–10.00 or PENDING"
            onChange={(e) => setNextCgpa(e.target.value)}
            className="w-full min-h-[38px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 font-mono text-xs text-[var(--color-ink)] tabular-nums"
          />
        </label>
      </div>

      {/* Editable Subject List */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--color-ink)]">
            Subjects ({drafts.filter((d) => !d.removed).length} active)
          </h3>
          <button
            type="button"
            onClick={() => {
              setDrafts(buildInitialDrafts(row));
              setNextGpa(row.summary?.semesterIiiGpa || '');
              setNextCgpa(row.summary?.cgpaUpToSemesterIii || '');
            }}
            className="text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-accent)] inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset draft</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {drafts.map((d) => {
            const codeKey = d.courseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
            const isDupCode = !d.removed && liveDuplicateCodes.has(codeKey);
            const isHinted = !d.removed && d.originalCode && duplicateCodeSet.has(d.originalCode);

            return (
              <div
                key={d.localId}
                className={`rounded-xl border p-3 space-y-2 transition-colors ${
                  d.removed
                    ? 'border-[var(--color-bad-border)] bg-[var(--color-bad-soft)]/50 opacity-75'
                    : isDupCode
                      ? 'border-[var(--color-bad-border)] bg-[var(--color-bad-soft)]/30'
                      : isHinted
                        ? 'border-[var(--color-warn-border)] bg-[var(--color-warn-soft)]/25'
                        : d.isNew
                          ? 'border-[var(--color-ok-border)] bg-[var(--color-ok-soft)]/25'
                          : 'border-[var(--color-line)] bg-[var(--color-canvas)]/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-2 flex-1 min-w-0">
                    <input
                      type="text"
                      disabled={d.removed}
                      aria-label="Course code"
                      value={d.courseCode}
                      onChange={(e) => updateRow(d.localId, { courseCode: e.target.value.toUpperCase() })}
                      className={`min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono font-semibold text-[var(--color-accent)] disabled:opacity-60 ${
                        d.removed ? 'line-through' : ''
                      }`}
                    />
                    <input
                      type="text"
                      disabled={d.removed}
                      aria-label="Course name"
                      value={d.courseNameSnapshot}
                      onChange={(e) => updateRow(d.localId, { courseNameSnapshot: e.target.value })}
                      className={`min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2.5 text-xs text-[var(--color-ink)] disabled:opacity-60 ${
                        d.removed ? 'line-through' : ''
                      }`}
                    />
                  </div>

                  {d.removed ? (
                    <button
                      type="button"
                      onClick={() => updateRow(d.localId, { removed: false })}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--color-ink)] border border-[var(--color-line-strong)] rounded-lg hover:border-[var(--color-accent-border)] cursor-pointer shrink-0"
                    >
                      Undo
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateRow(d.localId, { removed: true })}
                      className="p-2 text-[var(--color-ink-muted)] hover:text-[var(--color-bad)] rounded-lg cursor-pointer shrink-0"
                      aria-label={`Remove ${d.courseCode}`}
                      title="Remove this subject from the new revision"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {!d.removed && (
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <select
                      aria-label="Result status"
                      value={d.resultStatus}
                      onChange={(e) => updateRow(d.localId, { resultStatus: e.target.value as ResultStatus })}
                      className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]"
                    >
                      {ALL_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {RESULT_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Verified grade"
                      disabled={d.resultStatus !== 'GRADED'}
                      value={d.resultStatus === 'GRADED' ? d.verifiedGrade : ''}
                      onChange={(e) => updateRow(d.localId, { verifiedGrade: e.target.value })}
                      className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono text-[var(--color-ink)] disabled:opacity-45"
                    >
                      <option value="">No grade</option>
                      {APPROVED_GRADES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      aria-label="Grade point"
                      disabled={d.resultStatus !== 'GRADED'}
                      placeholder="GP"
                      value={d.resultStatus === 'GRADED' ? d.verifiedGradePoint : ''}
                      onChange={(e) => updateRow(d.localId, { verifiedGradePoint: e.target.value })}
                      className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono tabular-nums text-[var(--color-ink)] disabled:opacity-45"
                    />
                  </div>
                )}

                {d.removed && (
                  <p className="text-[11px] font-mono text-[var(--color-bad)]">
                    Queued for removal in r{nextRevNo} (preserved in older history)
                  </p>
                )}
                {isDupCode && (
                  <p className="text-[11px] font-mono text-[var(--color-bad)]">
                    Duplicate course code — remove or rename one before saving.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Add Missing Subject */}
      <div className="rounded-xl border border-dashed border-[var(--color-line-strong)] bg-[var(--color-canvas)]/40 p-3.5 space-y-2.5">
        <p className="text-xs font-semibold text-[var(--color-ink)]">Add a missing subject</p>
        <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-2">
          <input
            type="text"
            placeholder="Code"
            value={addCode}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              setAddCode(v);
              const match = subjectMaster.find((m) => m.courseCode === v.trim());
              if (match && !addName) setAddName(match.officialCourseName);
            }}
            className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono text-[var(--color-ink)]"
          />
          <input
            type="text"
            placeholder="Course title"
            value={addName}
            onChange={(e) => setAddName(e.target.value)}
            className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2.5 text-xs text-[var(--color-ink)]"
          />
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-[1fr_90px_80px_auto] gap-2">
          <select
            value={addStatus}
            onChange={(e) => setAddStatus(e.target.value as ResultStatus)}
            className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]"
          >
            {ALL_STATUSES.map((st) => (
              <option key={st} value={st}>
                {RESULT_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
          <select
            disabled={addStatus !== 'GRADED'}
            value={addGrade}
            onChange={(e) => setAddGrade(e.target.value)}
            className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono text-[var(--color-ink)] disabled:opacity-45"
          >
            {APPROVED_GRADES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <input
            type="text"
            disabled={addStatus !== 'GRADED'}
            placeholder="GP"
            value={addGp}
            onChange={(e) => setAddGp(e.target.value)}
            className="min-h-[34px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 text-xs font-mono text-[var(--color-ink)] disabled:opacity-45"
          />
          <button
            type="button"
            onClick={handleAddSubject}
            className="btn-motion px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer col-span-3 sm:col-span-1"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        </div>
      </div>

      {/* Commit Summary & Reason */}
      <div className="rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)]/60 p-4 space-y-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-accent)]" />
            <span>
              {changeSummary.count === 0
                ? 'No changes queued yet'
                : `${changeSummary.count} change(s) ready to commit as r${nextRevNo}`}
            </span>
          </p>
          {changeSummary.changeSummary && (
            <p className="font-mono text-[11px] text-[var(--color-accent)] leading-relaxed break-words">
              {changeSummary.changeSummary}
            </p>
          )}
          <p className="text-[11px] text-[var(--color-ink-muted)]">
            Never overwrites revision r{currentRevNo}. Commits a brand-new immutable snapshot while removing duplicates from active results, exports, and analytics.
          </p>
        </div>

        <input
          type="text"
          required
          placeholder="Mandatory audit reason (e.g. Removed duplicate course entered twice)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full min-h-[38px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
        />

        <button
          type="submit"
          disabled={saving || changeSummary.count === 0 || liveDuplicateCodes.size > 0}
          className="btn-motion btn-gold px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>Commit revision r{nextRevNo}</span>
        </button>
      </div>
    </form>
  );
}
