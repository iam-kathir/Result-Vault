import { SEMESTER_OPTIONS } from '../data/specConstants';
import {
  DerivedFinalResultRow,
  OcrAuditRecord,
  RosterRecord,
  SemesterCode,
  SemesterSummaryRecord,
  SubmissionHistoryRecord,
  SubjectMasterRecord,
  SubjectResultRecord,
  UnmatchedCourseRecord,
} from '../types/domain';
import { isPendingAcademicMarker } from './validation';

export interface SubjectBacklogStudent {
  row: DerivedFinalResultRow;
  resultStatus: string;
  grade: string;
  gradePoint: string;
}

export interface SubjectAnalyticsRow {
  courseCode: string;
  courseName: string;
  entries: number;
  gradedCount: number;
  passCount: number;
  passPct: number;
  uCount: number;
  nonGradeCount: number;
  avgGp: number | null;
  flaggedStudents: SubjectBacklogStudent[];
}

export interface CrossSemesterClassStat {
  semester: SemesterCode;
  submittedCount: number;
  avgGpa: number | null;
  avgCgpa: number | null;
  highestGpa: number | null;
}

export interface CrossSemesterStudentRow {
  roster: RosterRecord;
  bySemester: Partial<Record<SemesterCode, { gpa: number | null; cgpa: number | null; rev: number; row: DerivedFinalResultRow }>>;
  semestersSubmitted: SemesterCode[];
  avgGpa: number | null;
  deltaGpa: number | null;
}

export type HealthSeverity = 'high' | 'medium' | 'info';

export type HealthCategory =
  | 'DUPLICATE_SUBJECT'
  | 'UNMATCHED_DUPLICATE'
  | 'STUCK_PENDING'
  | 'GPA_ANOMALY'
  | 'GRADE_GP_MISMATCH'
  | 'UNRESOLVED_UNMATCHED'
  | 'INACTIVE_WITH_SUBMISSION';

export interface DataHealthIssue {
  id: string;
  severity: HealthSeverity;
  category: HealthCategory;
  title: string;
  detail: string;
  registerNumberText?: string;
  semester?: SemesterCode;
  row?: DerivedFinalResultRow;
  actionKind: 'edit_subjects' | 'review_queue' | 'pending_tab';
  actionLabel: string;
}

export interface DuplicateHint {
  courseCode: string;
  reason: string;
}

export function detectDuplicatesInStudentRow(row: DerivedFinalResultRow): DuplicateHint[] {
  const hints: DuplicateHint[] = [];
  const nameToCodes = new Map<string, string[]>();
  const gradeGpPairs = new Map<string, string[]>();

  for (const s of row.subjects) {
    const normName = s.courseNameSnapshot.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    if (normName.length >= 4) {
      const list = nameToCodes.get(normName) || [];
      list.push(s.courseCode);
      nameToCodes.set(normName, list);
    }
    if (s.verifiedGrade && s.verifiedGradePoint) {
      const key = `${s.verifiedGrade}|${s.verifiedGradePoint}`;
      const list = gradeGpPairs.get(key) || [];
      list.push(s.courseCode);
      gradeGpPairs.set(key, list);
    }
  }

  for (const [, codes] of nameToCodes.entries()) {
    if (codes.length > 1) {
      codes.forEach((c) => {
        hints.push({
          courseCode: c,
          reason: `Same title as ${codes.filter((x) => x !== c).join(', ')}`,
        });
      });
    }
  }

  for (const u of row.unmatched) {
    if (u.disposition === 'STUDENT_REVIEWED') continue;
    const matchByCode = row.subjects.find(
      (s) => s.courseCode.toUpperCase() === u.normalizedCourseCode.toUpperCase()
    );
    const matchByNameAndMarks = row.subjects.find(
      (s) =>
        u.rawCourseName.trim().length >= 4 &&
        s.courseNameSnapshot.trim().toLowerCase() === u.rawCourseName.trim().toLowerCase() &&
        (!u.rawGrade || s.verifiedGrade.toUpperCase() === u.rawGrade.toUpperCase())
    );
    if (matchByCode) {
      hints.push({
        courseCode: matchByCode.courseCode,
        reason: `Also listed as unmatched "${u.rawCourseCode}"`,
      });
    } else if (matchByNameAndMarks) {
      hints.push({
        courseCode: matchByNameAndMarks.courseCode,
        reason: `Unmatched "${u.rawCourseCode}" has same title/marks`,
      });
    }
  }

  return hints;
}

export function computeSubjectAnalytics(
  rows: DerivedFinalResultRow[],
  subjectMaster: SubjectMasterRecord[]
): SubjectAnalyticsRow[] {
  const masterName = new Map(subjectMaster.map((m) => [m.courseCode, m.officialCourseName]));
  const buckets = new Map<
    string,
    {
      courseCode: string;
      courseName: string;
      entries: number;
      gradedCount: number;
      passCount: number;
      uCount: number;
      nonGradeCount: number;
      gpSum: number;
      gpCount: number;
      flaggedStudents: SubjectBacklogStudent[];
    }
  >();

  for (const row of rows) {
    if (row.submissionStateLabel !== 'SUBMITTED') continue;
    for (const s of row.subjects) {
      let b = buckets.get(s.courseCode);
      if (!b) {
        b = {
          courseCode: s.courseCode,
          courseName: masterName.get(s.courseCode) || s.courseNameSnapshot || s.courseCode,
          entries: 0,
          gradedCount: 0,
          passCount: 0,
          uCount: 0,
          nonGradeCount: 0,
          gpSum: 0,
          gpCount: 0,
          flaggedStudents: [],
        };
        buckets.set(s.courseCode, b);
      }
      b.entries++;
      const g = (s.verifiedGrade || '').trim().toUpperCase();
      if (s.resultStatus === 'GRADED' && g) {
        b.gradedCount++;
        if (g === 'U') {
          b.uCount++;
          b.flaggedStudents.push({
            row,
            resultStatus: s.resultStatus,
            grade: g,
            gradePoint: s.verifiedGradePoint,
          });
        } else {
          b.passCount++;
        }
      } else if (s.resultStatus !== 'PRESENT' && s.resultStatus !== 'ATTENDED') {
        b.nonGradeCount++;
        b.flaggedStudents.push({
          row,
          resultStatus: s.resultStatus,
          grade: g,
          gradePoint: s.verifiedGradePoint,
        });
      }
      const gp = parseFloat(s.verifiedGradePoint || '');
      if (Number.isFinite(gp) && gp >= 0 && gp <= 10) {
        b.gpSum += gp;
        b.gpCount++;
      }
    }
  }

  return [...buckets.values()]
    .map((b) => ({
      courseCode: b.courseCode,
      courseName: b.courseName,
      entries: b.entries,
      gradedCount: b.gradedCount,
      passCount: b.passCount,
      passPct: b.gradedCount > 0 ? (b.passCount / b.gradedCount) * 100 : 100,
      uCount: b.uCount,
      nonGradeCount: b.nonGradeCount,
      avgGp: b.gpCount > 0 ? b.gpSum / b.gpCount : null,
      flaggedStudents: b.flaggedStudents.sort((a, c) =>
        a.row.roster.registerNumberText.localeCompare(c.row.roster.registerNumberText)
      ),
    }))
    .sort((a, b) => b.uCount - a.uCount || a.passPct - b.passPct || a.courseCode.localeCompare(b.courseCode));
}

export function computeCrossSemesterProgress(
  allDerivedRows: DerivedFinalResultRow[],
  includeSynthetic: boolean
): {
  classStats: CrossSemesterClassStat[];
  students: CrossSemesterStudentRow[];
  activeSemesters: SemesterCode[];
} {
  const scoped = includeSynthetic ? allDerivedRows : allDerivedRows.filter((r) => !r.roster.isSyntheticSample);
  const submitted = scoped.filter((r) => r.submissionStateLabel === 'SUBMITTED' && r.semester);

  const semSet = new Set<SemesterCode>();
  const studentMap = new Map<string, CrossSemesterStudentRow>();
  const semStats = new Map<SemesterCode, { gpas: number[]; cgpas: number[]; count: number }>();

  for (const row of submitted) {
    const sem = row.semester!;
    semSet.add(sem);

    const gpaVal = parseFloat(row.summary?.semesterIiiGpa || '');
    const cgpaVal = parseFloat(row.summary?.cgpaUpToSemesterIii || '');
    const gpa = Number.isFinite(gpaVal) ? gpaVal : null;
    const cgpa = Number.isFinite(cgpaVal) ? cgpaVal : null;

    let st = semStats.get(sem);
    if (!st) {
      st = { gpas: [], cgpas: [], count: 0 };
      semStats.set(sem, st);
    }
    st.count++;
    if (gpa !== null) st.gpas.push(gpa);
    if (cgpa !== null) st.cgpas.push(cgpa);

    let studentRow = studentMap.get(row.roster.registerNumberText);
    if (!studentRow) {
      studentRow = {
        roster: row.roster,
        bySemester: {},
        semestersSubmitted: [],
        avgGpa: null,
        deltaGpa: null,
      };
      studentMap.set(row.roster.registerNumberText, studentRow);
    }
    studentRow.bySemester[sem] = {
      gpa,
      cgpa,
      rev: row.latest?.revisionNo || 1,
      row,
    };
  }

  const activeSemesters = SEMESTER_OPTIONS.filter((s) => semSet.has(s));

  const classStats: CrossSemesterClassStat[] = activeSemesters.map((sem) => {
    const st = semStats.get(sem)!;
    return {
      semester: sem,
      submittedCount: st.count,
      avgGpa: st.gpas.length > 0 ? st.gpas.reduce((a, b) => a + b, 0) / st.gpas.length : null,
      avgCgpa: st.cgpas.length > 0 ? st.cgpas.reduce((a, b) => a + b, 0) / st.cgpas.length : null,
      highestGpa: st.gpas.length > 0 ? Math.max(...st.gpas) : null,
    };
  });

  const students = [...studentMap.values()]
    .map((s) => {
      const sems = activeSemesters.filter((sem) => Boolean(s.bySemester[sem]));
      const gpas = sems
        .map((sem) => s.bySemester[sem]?.gpa)
        .filter((v): v is number => v !== null && v !== undefined);
      const avgGpa = gpas.length > 0 ? gpas.reduce((a, b) => a + b, 0) / gpas.length : null;
      const firstGpa = sems.length >= 2 ? s.bySemester[sems[0]]?.gpa ?? null : null;
      const lastGpa = sems.length >= 2 ? s.bySemester[sems[sems.length - 1]]?.gpa ?? null : null;
      const deltaGpa = firstGpa !== null && lastGpa !== null ? lastGpa - firstGpa : null;
      return { ...s, semestersSubmitted: sems, avgGpa, deltaGpa };
    })
    .sort((a, b) => b.semestersSubmitted.length - a.semestersSubmitted.length || (b.avgGpa ?? -1) - (a.avgGpa ?? -1));

  return { classStats, students, activeSemesters };
}

export function computeDataHealthIssues(params: {
  derivedRows: DerivedFinalResultRow[];
  history: SubmissionHistoryRecord[];
  summaries: SemesterSummaryRecord[];
  results: SubjectResultRecord[];
  unmatched: UnmatchedCourseRecord[];
  audits: OcrAuditRecord[];
  includeSynthetic: boolean;
}): DataHealthIssue[] {
  const { derivedRows, history, includeSynthetic } = params;
  const scopedRows = includeSynthetic ? derivedRows : derivedRows.filter((r) => !r.roster.isSyntheticSample);
  const scopedHistory = includeSynthetic ? history : history.filter((h) => !h.isSyntheticSample);
  const issues: DataHealthIssue[] = [];

  for (const row of scopedRows) {
    const reg = row.roster.registerNumberText;
    const name = row.roster.officialName;
    const semTag = row.semester ? ` (Sem ${row.semester})` : '';

    if (row.submissionStateLabel === 'SUBMITTED') {
      // 1. Duplicate course titles inside committed subjects
      const titleMap = new Map<string, string[]>();
      for (const s of row.subjects) {
        const key = s.courseNameSnapshot.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        if (key.length < 4) continue;
        const arr = titleMap.get(key) || [];
        arr.push(s.courseCode);
        titleMap.set(key, arr);
      }
      for (const [, codes] of titleMap.entries()) {
        if (codes.length > 1) {
          issues.push({
            id: `dup-${reg}-${row.semester || 'N'}-${codes.join('_')}`,
            severity: 'high',
            category: 'DUPLICATE_SUBJECT',
            title: `Duplicate subject title for ${name}${semTag}`,
            detail: `Courses ${codes.join(' and ')} share the exact same title. Remove or edit the duplicate in Manage Subjects.`,
            registerNumberText: reg,
            semester: row.semester,
            row,
            actionKind: 'edit_subjects',
            actionLabel: 'Fix subjects',
          });
        }
      }

      // 2. Unmatched course matching an already-saved subject (same code or same name+marks)
      for (const u of row.unmatched) {
        if (u.disposition === 'STUDENT_REVIEWED') continue;
        const sameCode = row.subjects.find(
          (s) => s.courseCode.toUpperCase() === u.normalizedCourseCode.toUpperCase()
        );
        const sameNameMarks = row.subjects.find(
          (s) =>
            u.rawCourseName.trim().length >= 4 &&
            s.courseNameSnapshot.trim().toLowerCase() === u.rawCourseName.trim().toLowerCase() &&
            (!u.rawGrade || s.verifiedGrade.toUpperCase() === u.rawGrade.toUpperCase())
        );
        if (sameCode || sameNameMarks) {
          const match = sameCode || sameNameMarks!;
          issues.push({
            id: `udup-${u.submissionId}-${u.rawCourseCode}`,
            severity: 'high',
            category: 'UNMATCHED_DUPLICATE',
            title: `Possible duplicate extra subject for ${name}${semTag}`,
            detail: `Unmatched "${u.rawCourseCode}" matches saved subject ${match.courseCode} (${match.verifiedGrade || '—'} / ${match.verifiedGradePoint || '—'}). Review or remove it.`,
            registerNumberText: reg,
            semester: row.semester,
            row,
            actionKind: 'review_queue',
            actionLabel: 'Review item',
          });
        }
      }

      // 3. GPA anomalies (allow explicit NA / NR / PENDING revaluation markers)
      const rawGpa = (row.summary?.semesterIiiGpa || '').trim();
      const rawCgpa = (row.summary?.cgpaUpToSemesterIii || '').trim();
      const gpaPending = isPendingAcademicMarker(rawGpa);
      const cgpaPending = isPendingAcademicMarker(rawCgpa);
      const gpaVal = parseFloat(rawGpa);
      const cgpaVal = parseFloat(rawCgpa);
      const gpaInvalid = !gpaPending && (!Number.isFinite(gpaVal) || gpaVal < 0 || gpaVal > 10);
      const cgpaInvalid = !cgpaPending && (!Number.isFinite(cgpaVal) || cgpaVal < 0 || cgpaVal > 10);
      if (gpaInvalid || cgpaInvalid) {
        issues.push({
          id: `gpa-${reg}-${row.semester || 'N'}`,
          severity: 'high',
          category: 'GPA_ANOMALY',
          title: `Missing or out-of-range GPA for ${name}${semTag}`,
          detail: `Recorded GPA "${rawGpa || '—'}" / CGPA "${rawCgpa || '—'}".`,
          registerNumberText: reg,
          semester: row.semester,
          row,
          actionKind: 'edit_subjects',
          actionLabel: 'Edit GPA',
        });
      }

      // 4. Grade U paired with non-zero passing grade point
      for (const s of row.subjects) {
        const gp = parseFloat(s.verifiedGradePoint || '');
        if (s.verifiedGrade === 'U' && Number.isFinite(gp) && gp > 0) {
          issues.push({
            id: `u-gp-${reg}-${row.semester || 'N'}-${s.courseCode}`,
            severity: 'medium',
            category: 'GRADE_GP_MISMATCH',
            title: `U grade with positive GP for ${name}${semTag}`,
            detail: `${s.courseCode} is marked Grade U with Grade Point ${s.verifiedGradePoint}. Verify against marksheet.`,
            registerNumberText: reg,
            semester: row.semester,
            row,
            actionKind: 'edit_subjects',
            actionLabel: 'Check subject',
          });
        }
      }

      // 5. Inactive student with submission
      if (!row.roster.active) {
        issues.push({
          id: `inactive-${reg}-${row.semester || 'N'}`,
          severity: 'info',
          category: 'INACTIVE_WITH_SUBMISSION',
          title: `Inactive roster student has a submission: ${name}`,
          detail: `${reg} is marked inactive in Roster Manager but holds a committed result.`,
          registerNumberText: reg,
          semester: row.semester,
          row,
          actionKind: 'edit_subjects',
          actionLabel: 'Inspect',
        });
      }

      // 6. Unresolved unmatched courses
      const unresolvedCount = row.unmatched.filter((u) => u.disposition !== 'STUDENT_REVIEWED').length;
      if (unresolvedCount > 0) {
        issues.push({
          id: `unres-${reg}-${row.semester || 'N'}`,
          severity: 'medium',
          category: 'UNRESOLVED_UNMATCHED',
          title: `${unresolvedCount} unmatched course(s) need review for ${name}${semTag}`,
          detail: `Triage these extra or mistyped course rows inside the Review Queue.`,
          registerNumberText: reg,
          semester: row.semester,
          row,
          actionKind: 'review_queue',
          actionLabel: 'Open queue',
        });
      }
    }
  }

  // 7. Stuck PENDING submissions (never committed)
  const pendingHistory = scopedHistory.filter((h) => h.submissionState === 'PENDING');
  for (const h of pendingHistory) {
    const matchedRow = scopedRows.find((r) => r.roster.registerNumberText === h.registerNumberText);
    issues.push({
      id: `stuck-${h.submissionId}`,
      severity: 'medium',
      category: 'STUCK_PENDING',
      title: `Incomplete PENDING submission (${h.registerNumberText})`,
      detail: `Revision r${h.revisionNo} (Sem ${h.semester || '?'}) started committing but remains in PENDING state.`,
      registerNumberText: h.registerNumberText,
      semester: h.semester,
      row: matchedRow,
      actionKind: 'pending_tab',
      actionLabel: 'View pending',
    });
  }

  const order: Record<HealthSeverity, number> = { high: 0, medium: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || a.title.localeCompare(b.title));
}

/**
 * Converts a UTC ISO string (or Date) into the YYYY-MM-DDTHH:MM format expected by <input type="datetime-local">
 * using the browser's local clock so the picker shows natural local time.
 */
export function utcIsoToLocalInputValue(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Converts a <input type="datetime-local"> value back into an ISO UTC timestamp string.
 */
export function localInputValueToUtcIso(localVal: string): string {
  const trimmed = localVal.trim();
  if (!trimmed) return '';
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}
