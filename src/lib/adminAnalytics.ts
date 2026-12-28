import {
  AdminCorrectionRecord,
  DerivedFinalResultRow,
  SemesterCode,
  SubmissionHistoryRecord,
  SubjectResultRecord,
  SemesterSummaryRecord,
} from '../types/domain';
import { APPROVED_GRADES, RESULT_STATUS_LABELS } from '../data/specConstants';
import { formatUtcInTimezone } from './validation';

export interface GpaBand {
  id: '9_10' | '8_899' | '7_799' | '6_699' | '5_599' | 'below_5';
  label: string;
  shortLabel: string;
  min: number;
  max: number;
  count: number;
  pct: number;
  color: string;
}

export interface TimelinePoint {
  dateKey: string;
  label: string;
  dailyCount: number;
  cumulativeCount: number;
}

export interface GradeDistributionItem {
  grade: string;
  count: number;
  pct: number;
  isPass: boolean;
}

export interface TopPerformerRow {
  rank: number;
  row: DerivedFinalResultRow;
  gpa: number;
  cgpa: number | null;
}

export interface ClassAnalyticsSummary {
  expectedActive: number;
  submittedActive: number;
  notSubmittedActive: number;
  pendingReviewActive: number;
  completionPct: number;
  gpaCount: number;
  averageGpa: number | null;
  medianGpa: number | null;
  highestGpa: number | null;
  lowestGpa: number | null;
  averageCgpa: number | null;
  uGradeStudents: number;
  correctedStudents: number;
  revisedStudents: number;
  gpaBands: GpaBand[];
  timeline: TimelinePoint[];
  gradeDistribution: GradeDistributionItem[];
  topPerformers: TopPerformerRow[];
  nonGradeStatusCounts: Array<{ status: string; label: string; count: number }>;
}

export interface PendingStudentEntry {
  row: DerivedFinalResultRow;
  status: 'LINKED_NOT_SUBMITTED' | 'NEVER_SIGNED_IN';
  registerNumberText: string;
  officialName: string;
  email: string;
  semester: SemesterCode | '';
}

export interface RevisionDiffEntry {
  fieldKey: string;
  label: string;
  category: 'SUMMARY' | 'STATUS' | 'GRADE' | 'GRADE_POINT';
  beforeValue: string;
  afterValue: string;
  changed: boolean;
  adminReason?: string;
  adminEmail?: string;
}

const GPA_BAND_DEFS: Array<Omit<GpaBand, 'count' | 'pct'>> = [
  { id: '9_10', label: '9.00–10.00', shortLabel: '9.0+', min: 9.0, max: 10.001, color: '#e8c476' },
  { id: '8_899', label: '8.00–8.99', shortLabel: '8.0–8.99', min: 8.0, max: 9.0, color: '#34d399' },
  { id: '7_799', label: '7.00–7.99', shortLabel: '7.0–7.99', min: 7.0, max: 8.0, color: '#6ee7b7' },
  { id: '6_699', label: '6.00–6.99', shortLabel: '6.0–6.99', min: 6.0, max: 7.0, color: '#fbbf24' },
  { id: '5_599', label: '5.00–5.99', shortLabel: '5.0–5.99', min: 5.0, max: 6.0, color: '#f59e0b' },
  { id: 'below_5', label: 'Below 5.00', shortLabel: '< 5.0', min: -0.001, max: 5.0, color: '#fb7185' },
];

export function matchesGpaBand(gpaStr: string | undefined, bandId: string): boolean {
  if (bandId === 'all') return true;
  const val = parseFloat(gpaStr || '');
  if (!Number.isFinite(val)) return false;
  if (bandId === '9_10') return val >= 9.0 && val <= 10.001;
  if (bandId === '8_899') return val >= 8.0 && val < 9.0;
  if (bandId === '7_799') return val >= 7.0 && val < 8.0;
  if (bandId === '6_699') return val >= 6.0 && val < 7.0;
  if (bandId === '5_599') return val >= 5.0 && val < 6.0;
  if (bandId === 'below_5') return val < 5.0;
  if (bandId === 'below_7') return val < 7.0;
  return true;
}

export function getGpaBandLabel(bandId: string): string {
  const match = GPA_BAND_DEFS.find((b) => b.id === bandId);
  if (match) return match.label;
  if (bandId === 'below_7') return 'Below 7.00';
  return 'All GPAs';
}

function getDateKeyInTimezone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value || '0000';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function computeClassAnalytics(
  rows: DerivedFinalResultRow[],
  expectedActiveRosterCount: number,
  displayTimezone: string
): ClassAnalyticsSummary {
  const activeRows = rows.filter((r) => r.roster.active);

  // Deduplicate active students when viewing ALL semesters so completion % never exceeds 100%
  const uniqueSubmittedRegs = new Set<string>();
  const uniquePendingRegs = new Set<string>();
  const uniqueActiveRegs = new Set<string>();

  for (const r of activeRows) {
    const reg = r.roster.registerNumberText;
    uniqueActiveRegs.add(reg);
    if (r.submissionStateLabel === 'SUBMITTED') uniqueSubmittedRegs.add(reg);
    else if (r.submissionStateLabel === 'PENDING_REVIEW') uniquePendingRegs.add(reg);
  }

  const expectedActive = expectedActiveRosterCount || uniqueActiveRegs.size;
  const submittedActive = uniqueSubmittedRegs.size;
  const pendingReviewActive = [...uniquePendingRegs].filter((reg) => !uniqueSubmittedRegs.has(reg)).length;
  const notSubmittedActive = Math.max(0, expectedActive - submittedActive - pendingReviewActive);
  const completionPct = expectedActive > 0 ? Math.min(100, (submittedActive / expectedActive) * 100) : 0;

  const submittedRows = rows.filter((r) => r.submissionStateLabel === 'SUBMITTED');

  const gpas: number[] = [];
  const cgpas: number[] = [];
  const bandCounts = new Map<GpaBand['id'], number>();
  GPA_BAND_DEFS.forEach((b) => bandCounts.set(b.id, 0));

  const dailyCounts = new Map<string, number>();
  const gradeCounts = new Map<string, number>();
  APPROVED_GRADES.forEach((g) => gradeCounts.set(g, 0));
  const nonGradeCounts = new Map<string, number>();

  const performerCandidates: Array<{ row: DerivedFinalResultRow; gpa: number; cgpa: number | null }> = [];
  let uGradeStudents = 0;
  let correctedStudents = 0;
  let revisedStudents = 0;

  for (const r of submittedRows) {
    if (r.hasUGrade) uGradeStudents++;
    if (r.hasCorrectedFields) correctedStudents++;
    if (r.revisionCount > 1) revisedStudents++;

    const gpaVal = parseFloat(r.summary?.semesterIiiGpa || '');
    const cgpaVal = parseFloat(r.summary?.cgpaUpToSemesterIii || '');
    const validCgpa = Number.isFinite(cgpaVal) ? cgpaVal : null;

    if (Number.isFinite(gpaVal) && gpaVal >= 0 && gpaVal <= 10) {
      gpas.push(gpaVal);
      performerCandidates.push({ row: r, gpa: gpaVal, cgpa: validCgpa });
      for (const def of GPA_BAND_DEFS) {
        if (gpaVal >= def.min && gpaVal < def.max) {
          bandCounts.set(def.id, (bandCounts.get(def.id) || 0) + 1);
          break;
        }
      }
    }
    if (validCgpa !== null && validCgpa >= 0 && validCgpa <= 10) {
      cgpas.push(validCgpa);
    }

    const commitDate = r.latest?.committedAtUtc || r.latest?.createdAtUtc;
    if (commitDate) {
      const key = getDateKeyInTimezone(commitDate, displayTimezone);
      dailyCounts.set(key, (dailyCounts.get(key) || 0) + 1);
    }

    for (const s of r.subjects) {
      const g = (s.verifiedGrade || '').trim().toUpperCase();
      if (g && gradeCounts.has(g)) {
        gradeCounts.set(g, (gradeCounts.get(g) || 0) + 1);
      } else if (s.resultStatus && s.resultStatus !== 'GRADED') {
        nonGradeCounts.set(s.resultStatus, (nonGradeCounts.get(s.resultStatus) || 0) + 1);
      }
    }
  }

  gpas.sort((a, b) => a - b);
  const gpaCount = gpas.length;
  const averageGpa = gpaCount > 0 ? gpas.reduce((acc, v) => acc + v, 0) / gpaCount : null;
  const medianGpa =
    gpaCount > 0
      ? gpaCount % 2 === 1
        ? gpas[(gpaCount - 1) / 2]
        : (gpas[gpaCount / 2 - 1] + gpas[gpaCount / 2]) / 2
      : null;
  const highestGpa = gpaCount > 0 ? gpas[gpaCount - 1] : null;
  const lowestGpa = gpaCount > 0 ? gpas[0] : null;
  const averageCgpa = cgpas.length > 0 ? cgpas.reduce((acc, v) => acc + v, 0) / cgpas.length : null;

  const gpaBands: GpaBand[] = GPA_BAND_DEFS.map((def) => {
    const count = bandCounts.get(def.id) || 0;
    return {
      ...def,
      count,
      pct: gpaCount > 0 ? (count / gpaCount) * 100 : 0,
    };
  });

  const sortedDateKeys = [...dailyCounts.keys()].sort((a, b) => a.localeCompare(b));
  let runningTotal = 0;
  const timeline: TimelinePoint[] = sortedDateKeys.map((dateKey) => {
    const dailyCount = dailyCounts.get(dateKey) || 0;
    runningTotal += dailyCount;
    return {
      dateKey,
      label: formatShortDate(dateKey),
      dailyCount,
      cumulativeCount: runningTotal,
    };
  });

  const totalGrades = [...gradeCounts.values()].reduce((acc, v) => acc + v, 0);
  const gradeDistribution: GradeDistributionItem[] = APPROVED_GRADES.map((grade) => {
    const count = gradeCounts.get(grade) || 0;
    return {
      grade,
      count,
      pct: totalGrades > 0 ? (count / totalGrades) * 100 : 0,
      isPass: grade !== 'U',
    };
  });

  const nonGradeStatusCounts = [...nonGradeCounts.entries()]
    .map(([status, count]) => ({
      status,
      label: RESULT_STATUS_LABELS[status as keyof typeof RESULT_STATUS_LABELS] || status,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  performerCandidates.sort((a, b) => {
    if (b.gpa !== a.gpa) return b.gpa - a.gpa;
    const cgpaA = a.cgpa ?? -1;
    const cgpaB = b.cgpa ?? -1;
    if (cgpaB !== cgpaA) return cgpaB - cgpaA;
    return a.row.roster.registerNumberText.localeCompare(b.row.roster.registerNumberText);
  });

  let prevGpa: number | null = null;
  let currentRank = 0;
  const topPerformers: TopPerformerRow[] = performerCandidates.slice(0, 12).map((item, idx) => {
    if (prevGpa === null || Math.abs(item.gpa - prevGpa) > 0.0001) {
      currentRank = idx + 1;
      prevGpa = item.gpa;
    }
    return {
      rank: currentRank,
      row: item.row,
      gpa: item.gpa,
      cgpa: item.cgpa,
    };
  });

  return {
    expectedActive,
    submittedActive,
    notSubmittedActive,
    pendingReviewActive,
    completionPct,
    gpaCount,
    averageGpa,
    medianGpa,
    highestGpa,
    lowestGpa,
    averageCgpa,
    uGradeStudents,
    correctedStudents,
    revisedStudents,
    gpaBands,
    timeline,
    gradeDistribution,
    topPerformers,
    nonGradeStatusCounts,
  };
}

export function computePendingStudents(
  rows: DerivedFinalResultRow[],
  fallbackSemester: SemesterCode | ''
): PendingStudentEntry[] {
  const seen = new Set<string>();
  const pending: PendingStudentEntry[] = [];

  for (const r of rows) {
    if (!r.roster.active) continue;
    if (r.submissionStateLabel === 'SUBMITTED') continue;
    const reg = r.roster.registerNumberText;
    if (seen.has(reg)) continue;
    seen.add(reg);

    pending.push({
      row: r,
      status: r.roster.googleSub ? 'LINKED_NOT_SUBMITTED' : 'NEVER_SIGNED_IN',
      registerNumberText: reg,
      officialName: r.roster.officialName,
      email: r.roster.collegeEmailLowercase,
      semester: r.semester || fallbackSemester,
    });
  }

  return pending.sort((a, b) => a.registerNumberText.localeCompare(b.registerNumberText));
}

export type ReminderTemplateId = 'gentle' | 'linked' | 'final';

export const REMINDER_TEMPLATES: Record<
  ReminderTemplateId,
  { label: string; description: string; subject: string; body: string }
> = {
  gentle: {
    label: 'Friendly holiday reminder',
    description: 'Warm nudge for the whole pending list',
    subject: 'Gentle reminder — Semester {{semester}} marksheet details',
    body: 'Warm season’s greetings, {{name}}!\n\nJust a kind reminder that your Semester {{semester}} marksheet submission ({{regNo}}) is still pending.{{deadlineClause}} If you are waiting on any previous revaluation grade or CGPA, you can type NA, NR, or PENDING directly and submit now.\n\nPlease reply to this email if you need any help.\nWarm regards & happy holidays!',
  },
  linked: {
    label: 'Signed-in follow-up',
    description: 'For classmates who logged in but did not finish',
    subject: 'Quick follow-up — please finish your Semester {{semester}} entry',
    body: 'Hi {{name}},\n\nHope you are having a wonderful holiday season! It looks like you signed in earlier with {{email}}, but your Semester {{semester}} marksheet details ({{regNo}}) are not submitted yet.{{deadlineClause}}\n\nKindly complete the final confirmation step when you have a moment (if any earlier GPA/CGPA is still awaiting revaluation results, you can enter NA, NR, or PENDING).\n\nThank you & warm wishes!',
  },
  final: {
    label: 'Final deadline push',
    description: 'Short urgent reminder before closing collection',
    subject: 'Action needed — Semester {{semester}} marksheet pending ({{regNo}})',
    body: 'Hi {{name}} ({{regNo}}),\n\nThis is a final reminder that your Semester {{semester}} marksheet entry is still pending.{{deadlineClause}} Kindly submit your details right away so our class records are complete before we wrap up.\n\nReply anytime if you hit any issue. Wishing you a great holiday ahead!',
  },
};

export function renderReminderText(
  template: string,
  params: {
    name?: string;
    regNo?: string;
    email?: string;
    semester: string;
    deadlineDate: Date | null;
    displayTimezone: string;
    pendingCount: number;
  }
): string {
  const deadlineClause = params.deadlineDate
    ? ` Kindly complete it before ${formatUtcInTimezone(params.deadlineDate, params.displayTimezone)}.`
    : '';
  return template
    .replaceAll('{{name}}', params.name || 'everyone')
    .replaceAll('{{regNo}}', params.regNo || '')
    .replaceAll('{{email}}', params.email || '')
    .replaceAll('{{semester}}', params.semester || 'current')
    .replaceAll('{{count}}', String(params.pendingCount))
    .replaceAll('{{deadlineClause}}', deadlineClause)
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildGroupRollCallMessage(
  pending: PendingStudentEntry[],
  semester: string,
  deadlineDate: Date | null,
  displayTimezone: string
): string {
  const deadlineLine = deadlineDate
    ? `\nDeadline: ${formatUtcInTimezone(deadlineDate, displayTimezone)}`
    : '';
  const listLines = pending.map((p, idx) => `${idx + 1}. ${p.officialName} (${p.registerNumberText})`);
  return `Season’s greetings! Semester ${semester || 'current'} Pending Submissions (${pending.length}):${deadlineLine}\n\n${listLines.join('\n')}\n\nKindly submit your verified marksheet details at the earliest. If earlier revaluation results are not announced yet, you may enter NA, NR, or PENDING. Happy holidays!`;
}

export function computeRevisionDiff(params: {
  baseHistory: SubmissionHistoryRecord;
  targetHistory: SubmissionHistoryRecord;
  summaries: SemesterSummaryRecord[];
  results: SubjectResultRecord[];
  corrections: AdminCorrectionRecord[];
}): RevisionDiffEntry[] {
  const { baseHistory, targetHistory, summaries, results, corrections } = params;
  const baseSummary = summaries.find((s) => s.submissionId === baseHistory.submissionId) || null;
  const targetSummary = summaries.find((s) => s.submissionId === targetHistory.submissionId) || null;
  const baseResults = new Map(
    results.filter((r) => r.submissionId === baseHistory.submissionId).map((r) => [r.courseCode, r])
  );
  const targetResults = new Map(
    results.filter((r) => r.submissionId === targetHistory.submissionId).map((r) => [r.courseCode, r])
  );

  const corrByField = new Map(
    corrections
      .filter((c) => c.newSubmissionId === targetHistory.submissionId)
      .map((c) => [c.fieldKey, c])
  );

  const entries: RevisionDiffEntry[] = [];

  const pushEntry = (
    fieldKey: string,
    label: string,
    category: RevisionDiffEntry['category'],
    beforeRaw: string,
    afterRaw: string
  ) => {
    const beforeValue = beforeRaw.trim();
    const afterValue = afterRaw.trim();
    const corr = corrByField.get(fieldKey);
    entries.push({
      fieldKey,
      label,
      category,
      beforeValue: beforeValue || '—',
      afterValue: afterValue || '—',
      changed: beforeValue !== afterValue,
      adminReason: corr?.reason,
      adminEmail: corr?.adminEmail,
    });
  };

  pushEntry(
    'SEMESTER_III_GPA',
    'Semester GPA',
    'SUMMARY',
    baseSummary?.semesterIiiGpa || '',
    targetSummary?.semesterIiiGpa || ''
  );
  pushEntry(
    'CGPA_UP_TO_SEMESTER_III',
    'Cumulative CGPA',
    'SUMMARY',
    baseSummary?.cgpaUpToSemesterIii || '',
    targetSummary?.cgpaUpToSemesterIii || ''
  );

  const allCodes = [...new Set([...baseResults.keys(), ...targetResults.keys()])].sort((a, b) =>
    a.localeCompare(b)
  );

  for (const code of allCodes) {
    const b = baseResults.get(code);
    const t = targetResults.get(code);
    pushEntry(
      `${code}.STATUS`,
      `${code} · Status`,
      'STATUS',
      b?.officialStatusCode ? `${b.resultStatus} (${b.officialStatusCode})` : b?.resultStatus || '',
      t?.officialStatusCode ? `${t.resultStatus} (${t.officialStatusCode})` : t?.resultStatus || ''
    );
    pushEntry(`${code}.GRADE`, `${code} · Grade`, 'GRADE', b?.verifiedGrade || '', t?.verifiedGrade || '');
    pushEntry(
      `${code}.GRADE_POINT`,
      `${code} · Grade Point`,
      'GRADE_POINT',
      b?.verifiedGradePoint || '',
      t?.verifiedGradePoint || ''
    );
  }

  return entries;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea copy for restricted iframe permissions
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
