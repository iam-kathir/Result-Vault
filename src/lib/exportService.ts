import * as XLSX from 'xlsx';
import {
  AdminCorrectionRecord,
  ConfigRecord,
  DerivedFinalResultRow,
  OcrAuditRecord,
  RosterRecord,
  SemesterSummaryRecord,
  SubjectMasterRecord,
  SubjectResultRecord,
  SubmissionHistoryRecord,
  UnmatchedCourseRecord,
} from '../types/domain';
import { formatUtcInTimezone, sanitizeFormulaCell } from './validation';

function csvEscape(raw: unknown): string {
  const safe = sanitizeFormulaCell(raw as string | number | boolean | null | undefined);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Forces string type ('s') and plain-text number format ('@') on every cell
 * so Excel / Google Sheets never converts 16-digit register numbers to scientific notation,
 * drops leading zeroes, or evaluates formulas (no leading apostrophe needed).
 */
function buildTextSheet(headers: string[], rows: Array<Array<unknown>>): XLSX.WorkSheet {
  const aoa: string[][] = [
    headers.map((h) => String(h ?? '')),
    ...rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : String(v)))),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, Math.min(34, h.length + 4)) }));
  return ws;
}

export interface ExportDataset {
  configs: ConfigRecord[];
  roster: RosterRecord[];
  subjectMaster: SubjectMasterRecord[];
  history: SubmissionHistoryRecord[];
  results: SubjectResultRecord[];
  summaries: SemesterSummaryRecord[];
  audits: OcrAuditRecord[];
  unmatched: UnmatchedCourseRecord[];
  corrections: AdminCorrectionRecord[];
  derivedRows: DerivedFinalResultRow[];
}

/**
 * Filters out synthetic test records by default so production exports never mix test data.
 */
export function filterDatasetForExport(data: ExportDataset, includeSynthetic = false): ExportDataset {
  if (includeSynthetic) return data;

  const syntheticSubIds = new Set(
    data.history.filter((h) => h.isSyntheticSample).map((h) => h.submissionId)
  );
  const syntheticRegs = new Set(
    data.roster.filter((r) => r.isSyntheticSample).map((r) => r.registerNumberText)
  );

  return {
    configs: data.configs,
    roster: data.roster.filter((r) => !r.isSyntheticSample),
    subjectMaster: data.subjectMaster,
    history: data.history.filter((h) => !h.isSyntheticSample && !syntheticSubIds.has(h.submissionId)),
    results: data.results.filter((r) => !r.isSyntheticSample && !syntheticSubIds.has(r.submissionId)),
    summaries: data.summaries.filter((s) => !s.isSyntheticSample && !syntheticSubIds.has(s.submissionId)),
    audits: data.audits.filter((a) => !a.isSyntheticSample && !syntheticSubIds.has(a.submissionId)),
    unmatched: data.unmatched.filter((u) => !u.isSyntheticSample && !syntheticSubIds.has(u.submissionId)),
    corrections: data.corrections.filter(
      (c) => !syntheticRegs.has(c.registerNumberText) && !syntheticSubIds.has(c.oldSubmissionId) && !syntheticSubIds.has(c.newSubmissionId)
    ),
    derivedRows: data.derivedRows.filter((d) => !d.roster.isSyntheticSample),
  };
}

export function buildFinalResultsTable(
  derivedRows: DerivedFinalResultRow[],
  subjectMaster: SubjectMasterRecord[]
): { headers: string[]; rows: string[][] } {
  const activeSubjects = subjectMaster.filter((s) => s.activeForCollection);
  const baseHeaders = [
    'Register_Number_Text',
    'Official_Name',
    'College_Email_Lowercase',
    'Semester',
    'Submission_Status',
    'Latest_Submission_ID',
    'Revision_No',
    'Submission_Type',
    'Committed_At_IST',
    'Semester_GPA',
    'Cumulative_CGPA',
    'Has_Corrected_Fields',
    'Has_Low_Confidence_Fields',
    'Has_Unmatched_Courses',
    'Has_U_Grade',
  ];
  const subjectHeaders = activeSubjects.flatMap((s) => [
    `${s.courseCode}_Status`,
    `${s.courseCode}_Grade`,
    `${s.courseCode}_GP`,
  ]);
  const headers = [...baseHeaders, ...subjectHeaders];

  const rows = derivedRows.map((d) => {
    const byCode = new Map(d.subjects.map((s) => [s.courseCode, s]));
    const base = [
      d.roster.registerNumberText,
      d.roster.officialName,
      d.roster.collegeEmailLowercase,
      d.summary?.semester || d.semester || '',
      d.submissionStateLabel,
      d.latest?.submissionId || '',
      d.latest ? String(d.latest.revisionNo) : '',
      d.latest?.submissionType || '',
      d.latest?.committedAtUtc ? formatUtcInTimezone(d.latest.committedAtUtc) : '',
      d.summary?.semesterIiiGpa || '',
      d.summary?.cgpaUpToSemesterIii || '',
      d.hasCorrectedFields ? 'TRUE' : 'FALSE',
      d.hasLowConfidenceFields ? 'TRUE' : 'FALSE',
      d.hasUnmatchedCourses ? 'TRUE' : 'FALSE',
      d.hasUGrade ? 'TRUE' : 'FALSE',
    ];
    const subj = activeSubjects.flatMap((m) => {
      const r = byCode.get(m.courseCode);
      if (!r) return ['', '', ''];
      return [
        r.officialStatusCode ? `${r.resultStatus} (${r.officialStatusCode})` : r.resultStatus,
        r.verifiedGrade,
        r.verifiedGradePoint,
      ];
    });
    return [...base, ...subj];
  });

  return { headers, rows };
}

/**
 * Builds a complete denormalized table of EVERY committed revision (never dropping older revisions).
 */
export function buildAllRevisionsTable(data: ExportDataset): { headers: string[]; rows: string[][] } {
  const activeSubjects = data.subjectMaster.filter((s) => s.activeForCollection);
  const summaryBySub = new Map(data.summaries.map((s) => [s.submissionId, s]));
  const latestCommittedByRegSem = new Map<string, SubmissionHistoryRecord>();
  for (const h of data.history) {
    if (h.submissionState !== 'COMMITTED') continue;
    const sem = summaryBySub.get(h.submissionId)?.semester || h.semester || '';
    const key = `${h.registerNumberText}__${sem}`;
    const prev = latestCommittedByRegSem.get(key);
    if (!prev || h.revisionNo > prev.revisionNo) {
      latestCommittedByRegSem.set(key, h);
    }
  }
  const rosterByReg = new Map(data.roster.map((r) => [r.registerNumberText, r]));
  const resultsBySub = new Map<string, SubjectResultRecord[]>();
  for (const r of data.results) {
    if (!resultsBySub.has(r.submissionId)) resultsBySub.set(r.submissionId, []);
    resultsBySub.get(r.submissionId)!.push(r);
  }

  const headers = [
    'Submission_ID',
    'Register_Number_Text',
    'Official_Name',
    'Semester',
    'Revision_No',
    'Is_Latest',
    'Submission_Type',
    'Submission_State',
    'Supersedes_Submission_ID',
    'Committed_At_IST',
    'Semester_GPA',
    'Cumulative_CGPA',
    'Payload_SHA256',
    'Is_Synthetic_Sample',
    ...activeSubjects.flatMap((s) => [
      `${s.courseCode}_Status`,
      `${s.courseCode}_Grade`,
      `${s.courseCode}_GP`,
      `${s.courseCode}_OCR_Grade`,
      `${s.courseCode}_OCR_GP`,
    ]),
  ];

  const sortedHistory = [...data.history].sort(
    (a, b) => a.registerNumberText.localeCompare(b.registerNumberText) || b.revisionNo - a.revisionNo
  );

  const rows = sortedHistory.map((h) => {
    const summary = summaryBySub.get(h.submissionId);
    const roster = rosterByReg.get(h.registerNumberText);
    const byCode = new Map((resultsBySub.get(h.submissionId) || []).map((r) => [r.courseCode, r]));
    const sem = summary?.semester || h.semester || '';
    const isLatest = latestCommittedByRegSem.get(`${h.registerNumberText}__${sem}`)?.submissionId === h.submissionId;

    return [
      h.submissionId,
      h.registerNumberText,
      roster?.officialName || '',
      sem,
      String(h.revisionNo),
      isLatest ? 'TRUE' : 'FALSE',
      h.submissionType,
      h.submissionState,
      h.supersedesSubmissionId,
      h.committedAtUtc ? formatUtcInTimezone(h.committedAtUtc) : '',
      summary?.semesterIiiGpa || '',
      summary?.cgpaUpToSemesterIii || '',
      h.payloadSha256,
      h.isSyntheticSample ? 'TRUE' : 'FALSE',
      ...activeSubjects.flatMap((m) => {
        const r = byCode.get(m.courseCode);
        if (!r) return ['', '', '', '', ''];
        return [
          r.officialStatusCode ? `${r.resultStatus} (${r.officialStatusCode})` : r.resultStatus,
          r.verifiedGrade,
          r.verifiedGradePoint,
          r.ocrGrade,
          r.ocrGradePoint,
        ];
      }),
    ];
  });

  return { headers, rows };
}

export function exportFinalResultsCsv(
  derivedRows: DerivedFinalResultRow[],
  subjectMaster: SubjectMasterRecord[],
  includeSynthetic = false
): void {
  const rowsToExport = includeSynthetic
    ? derivedRows
    : derivedRows.filter((d) => !d.roster.isSyntheticSample);
  const { headers, rows } = buildFinalResultsTable(rowsToExport, subjectMaster);
  const stamp = new Date().toISOString().slice(0, 10);
  downloadCsv(`Final_Results_${stamp}${includeSynthetic ? '_with_synthetic' : ''}.csv`, headers, rows);
}

export function exportAllRevisionsCsv(data: ExportDataset, includeSynthetic = false): void {
  const filtered = filterDatasetForExport(data, includeSynthetic);
  const { headers, rows } = buildAllRevisionsTable(filtered);
  const stamp = new Date().toISOString().slice(0, 10);
  downloadCsv(`All_Revisions_${stamp}${includeSynthetic ? '_with_synthetic' : ''}.csv`, headers, rows);
}

export function exportFullWorkbookXlsx(params: ExportDataset, includeSynthetic = false): void {
  const filtered = filterDatasetForExport(params, includeSynthetic);
  const wb = XLSX.utils.book_new();

  // Compute Is_Latest strictly from committed Submission_History rows per (student, semester)
  const summaryBySubForLatest = new Map(filtered.summaries.map((s) => [s.submissionId, s]));
  const latestCommittedByRegSem = new Map<string, SubmissionHistoryRecord>();
  for (const h of filtered.history) {
    if (h.submissionState !== 'COMMITTED') continue;
    const sem = summaryBySubForLatest.get(h.submissionId)?.semester || h.semester || '';
    const key = `${h.registerNumberText}__${sem}`;
    const prev = latestCommittedByRegSem.get(key);
    if (!prev || h.revisionNo > prev.revisionNo) {
      latestCommittedByRegSem.set(key, h);
    }
  }

  const finalTable = buildFinalResultsTable(filtered.derivedRows, filtered.subjectMaster);
  XLSX.utils.book_append_sheet(wb, buildTextSheet(finalTable.headers, finalTable.rows), 'Final_Results');

  const allRevisionsTable = buildAllRevisionsTable(filtered);
  XLSX.utils.book_append_sheet(wb, buildTextSheet(allRevisionsTable.headers, allRevisionsTable.rows), 'All_Revisions');

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Register_Number_Text', 'Official_Name', 'College_Email_Lowercase', 'Google_Sub',
        'Active', 'Identity_Status', 'Register_Format_Exception', 'Exception_Reason',
        'Linked_At_UTC', 'Updated_At_UTC', 'Updated_By_Sub', 'Is_Synthetic_Sample',
      ],
      filtered.roster.map((r) => [
        r.registerNumberText, r.officialName, r.collegeEmailLowercase, r.googleSub,
        String(r.active), r.identityStatus, String(r.registerFormatException), r.exceptionReason,
        r.linkedAtUtc?.toISOString() || '', r.updatedAtUtc?.toISOString() || '', r.updatedBySub,
        r.isSyntheticSample ? 'TRUE' : 'FALSE',
      ])
    ),
    'Roster'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Course_Code', 'Official_Course_Name', 'Course_Type', 'Semester', 'Active_For_Collection',
        'Official_Credits', 'Allowed_Result_Statuses', 'Allowed_Grades',
        'Grade_Point_Required', 'Master_Version',
      ],
      filtered.subjectMaster.map((s) => [
        s.courseCode, s.officialCourseName, s.courseType, s.semester || 'ALL', String(s.activeForCollection),
        s.officialCredits, s.allowedResultStatuses.join('|'), s.allowedGrades.join('|'),
        String(s.gradePointRequired), s.masterVersion,
      ])
    ),
    'Subject_Master'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Submission_ID', 'Register_Number_Text', 'Student_Google_Sub', 'Verified_Email',
        'Revision_No', 'Submission_Type', 'Supersedes_Submission_ID', 'Submission_State',
        'Payload_SHA256', 'Created_At_UTC', 'Committed_At_UTC', 'Schema_Version',
        'Provisional_Result_Flag', 'Is_Latest', 'Is_Synthetic_Sample',
      ],
      filtered.history.map((h) => [
        h.submissionId, h.registerNumberText, h.studentUid, h.verifiedEmail,
        String(h.revisionNo), h.submissionType, h.supersedesSubmissionId, h.submissionState,
        h.payloadSha256, h.createdAtUtc?.toISOString() || '', h.committedAtUtc?.toISOString() || '',
        h.schemaVersion, String(h.provisionalResultFlag),
        latestCommittedByRegSem.get(`${h.registerNumberText}__${summaryBySubForLatest.get(h.submissionId)?.semester || h.semester || ''}`)?.submissionId === h.submissionId ? 'TRUE' : 'FALSE',
        h.isSyntheticSample ? 'TRUE' : 'FALSE',
      ])
    ),
    'Submission_History'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Submission_ID', 'Register_Number_Text', 'Course_Code', 'Course_Name_Snapshot',
        'Result_Status', 'Official_Status_Code', 'Verified_Grade', 'Verified_Grade_Point',
        'OCR_Grade', 'OCR_Grade_Point', 'Extraction_Method', 'Review_State', 'Write_State',
      ],
      filtered.results.map((r) => [
        r.submissionId, r.registerNumberText, r.courseCode, r.courseNameSnapshot,
        r.resultStatus, r.officialStatusCode, r.verifiedGrade, r.verifiedGradePoint,
        r.ocrGrade, r.ocrGradePoint, r.extractionMethod, r.reviewState, r.writeState,
      ])
    ),
    'Subject_Results'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Submission_ID', 'Register_Number_Text', 'Semester', 'Semester_GPA',
        'Cumulative_CGPA', 'Final_Confirmation', 'Write_State',
      ],
      filtered.summaries.map((s) => [
        s.submissionId, s.registerNumberText, s.semester, s.semesterIiiGpa,
        s.cgpaUpToSemesterIii, String(s.finalConfirmation), s.writeState,
      ])
    ),
    'Semester_Summary'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Submission_ID', 'Field_Key', 'Course_Code', 'Original_OCR_Value',
        'Normalized_OCR_Value', 'Final_Verified_Value', 'Was_Corrected',
        'Confidence', 'Extraction_Method', 'Review_State', 'Write_State',
      ],
      filtered.audits.map((a) => [
        a.submissionId, a.fieldKey, a.courseCode, a.originalOcrValue,
        a.normalizedOcrValue, a.finalVerifiedValue, String(a.wasCorrected),
        a.confidence, a.extractionMethod, a.reviewState, a.writeState,
      ])
    ),
    'OCR_Audit'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Submission_ID', 'Raw_Course_Code', 'Normalized_Course_Code', 'Raw_Course_Name',
        'Raw_Grade', 'Raw_Grade_Point', 'Page_Number', 'Extraction_Method',
        'Confidence', 'Disposition', 'Write_State',
      ],
      filtered.unmatched.map((u) => [
        u.submissionId, u.rawCourseCode, u.normalizedCourseCode, u.rawCourseName,
        u.rawGrade, u.rawGradePoint, String(u.pageNumber), u.extractionMethod,
        u.confidence, u.disposition, u.writeState,
      ])
    ),
    'Unmatched_Courses'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      [
        'Correction_ID', 'Old_Submission_ID', 'New_Submission_ID', 'Register_Number_Text',
        'Field_Key', 'Previous_Value', 'Corrected_Value', 'Reason',
        'Admin_Google_Sub', 'Admin_Email', 'Created_At_UTC', 'Write_State',
      ],
      filtered.corrections.map((c) => [
        c.correctionId, c.oldSubmissionId, c.newSubmissionId, c.registerNumberText,
        c.fieldKey, c.previousValue, c.correctedValue, c.reason,
        c.adminGoogleSub, c.adminEmail, c.createdAtUtc?.toISOString() || '', c.writeState,
      ])
    ),
    'Admin_Corrections'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildTextSheet(
      ['Key', 'Value', 'Updated_At_UTC', 'Updated_By_Sub', 'Description'],
      filtered.configs.map((c) => [
        c.key, c.value, c.updatedAtUtc?.toISOString() || '', c.updatedBySub, c.description,
      ])
    ),
    'Config'
  );

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Academic_Results_Workbook_${stamp}${includeSynthetic ? '_with_synthetic' : ''}.xlsx`);
}

export interface CustomExportColumnGroups {
  identity: boolean;
  statusAndMeta: boolean;
  gpa: boolean;
  reviewFlags: boolean;
  subjects: boolean;
}

export interface CustomExportOptions {
  format: 'csv' | 'xlsx';
  scopeLabel: string;
  columns: CustomExportColumnGroups;
  includeSynthetic: boolean;
  rows: DerivedFinalResultRow[];
  subjectMaster: SubjectMasterRecord[];
}

export function buildCustomResultsTable(
  rows: DerivedFinalResultRow[],
  subjectMaster: SubjectMasterRecord[],
  columns: CustomExportColumnGroups,
  includeSynthetic: boolean
): { headers: string[]; rows: string[][] } {
  const cleanRows = includeSynthetic ? rows : rows.filter((d) => !d.roster.isSyntheticSample);
  const activeSubjects = subjectMaster.filter((s) => s.activeForCollection);

  const headers: string[] = [];
  if (columns.identity) {
    headers.push('Register_Number_Text', 'Official_Name', 'College_Email_Lowercase');
  }
  if (columns.statusAndMeta) {
    headers.push('Semester', 'Submission_Status', 'Revision_No', 'Submission_Type', 'Committed_At_IST', 'Google_Linked');
  }
  if (columns.gpa) {
    headers.push('Semester_GPA', 'Cumulative_CGPA');
  }
  if (columns.reviewFlags) {
    headers.push('Has_Corrected_Fields', 'Has_Low_Confidence_Fields', 'Has_Unmatched_Courses', 'Has_U_Grade');
  }
  if (columns.subjects) {
    headers.push(
      ...activeSubjects.flatMap((s) => [
        `${s.courseCode}_Status`,
        `${s.courseCode}_Grade`,
        `${s.courseCode}_GP`,
      ])
    );
  }

  const outRows = cleanRows.map((d) => {
    const line: string[] = [];
    if (columns.identity) {
      line.push(d.roster.registerNumberText, d.roster.officialName, d.roster.collegeEmailLowercase);
    }
    if (columns.statusAndMeta) {
      line.push(
        d.summary?.semester || d.semester || '',
        d.submissionStateLabel,
        d.latest ? String(d.latest.revisionNo) : '',
        d.latest?.submissionType || '',
        d.latest?.committedAtUtc ? formatUtcInTimezone(d.latest.committedAtUtc) : '',
        d.roster.googleSub ? 'LINKED' : 'UNLINKED'
      );
    }
    if (columns.gpa) {
      line.push(d.summary?.semesterIiiGpa || '', d.summary?.cgpaUpToSemesterIii || '');
    }
    if (columns.reviewFlags) {
      line.push(
        d.hasCorrectedFields ? 'TRUE' : 'FALSE',
        d.hasLowConfidenceFields ? 'TRUE' : 'FALSE',
        d.hasUnmatchedCourses ? 'TRUE' : 'FALSE',
        d.hasUGrade ? 'TRUE' : 'FALSE'
      );
    }
    if (columns.subjects) {
      const byCode = new Map(d.subjects.map((s) => [s.courseCode, s]));
      for (const m of activeSubjects) {
        const r = byCode.get(m.courseCode);
        if (!r) {
          line.push('', '', '');
        } else {
          line.push(
            r.officialStatusCode ? `${r.resultStatus} (${r.officialStatusCode})` : r.resultStatus,
            r.verifiedGrade,
            r.verifiedGradePoint
          );
        }
      }
    }
    return line;
  });

  return { headers, rows: outRows };
}

export function exportCustomDataset(opts: CustomExportOptions): { rowCount: number; colCount: number } {
  const { headers, rows } = buildCustomResultsTable(
    opts.rows,
    opts.subjectMaster,
    opts.columns,
    opts.includeSynthetic
  );
  const stamp = new Date().toISOString().slice(0, 10);
  const safeScope = opts.scopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const synthSuffix = opts.includeSynthetic ? '_with_synthetic' : '';

  if (opts.format === 'csv') {
    downloadCsv(`Custom_Results_${safeScope}_${stamp}${synthSuffix}.csv`, headers, rows);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, buildTextSheet(headers, rows), 'Custom_Results');
    XLSX.writeFile(wb, `Custom_Results_${safeScope}_${stamp}${synthSuffix}.xlsx`);
  }
  return { rowCount: rows.length, colCount: headers.length };
}

export function exportPendingStudentsCsv(
  pending: Array<{
    registerNumberText: string;
    officialName: string;
    email: string;
    status: string;
    semester: string;
  }>,
  semesterLabel: string
): void {
  const headers = ['Register_Number_Text', 'Official_Name', 'College_Email_Lowercase', 'Semester', 'Sign_In_Status'];
  const rows = pending.map((p) => [
    p.registerNumberText,
    p.officialName,
    p.email,
    p.semester,
    p.status === 'LINKED_NOT_SUBMITTED' ? 'Linked (Not Submitted)' : 'Never Signed In',
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  const safeSem = semesterLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  downloadCsv(`Pending_Students_${safeSem}_${stamp}.csv`, headers, rows);
}

