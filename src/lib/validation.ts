import {
  APPROVED_GRADES,
  DEFAULT_ACTIVE_SEMESTER,
  DEFAULT_DISPLAY_TIMEZONE,
  GPA_FEEDBACK_BANDS,
  OFFICIAL_NON_GRADE_STATUS_ALLOWLIST,
  REQUIRED_STUDENT_EMAIL_DOMAIN,
  SEMESTER_OPTIONS,
  U_GRADE_SUPPORT_MESSAGE,
} from '../data/specConstants';
import {
  ConfigRecord,
  EditableSubjectRow,
  GradeValue,
  ResultStatus,
  SemesterCode,
  SubjectMasterRecord,
} from '../types/domain';

export interface FieldValidationError {
  field: string;
  message: string;
}

export interface SubmissionValidationResult {
  valid: boolean;
  errors: FieldValidationError[];
  subjectErrors: Record<string, string[]>;
}

export interface LaunchGateState {
  collectionOpenFlag: boolean;
  openSelfRegistrationFlag: boolean;
  retentionApproved: boolean;
  activeConsentVersion: string;
  consentIsDraft: boolean;
  deadlineDate: Date | null;
  hasValidDeadline: boolean;
  deadlinePassed: boolean;
  displayTimezone: string;
  activeSemester: SemesterCode;
  maxFileSizeMb: number;
  provisionalResultFlag: boolean;
  commonPrefixVerified: boolean;
  productionOpenForStudent: boolean;
  blockingReasons: string[];
}

/**
 * Evaluates class submission status: open by default for the 59 verified Batch 2025
 * classmates unless paused via COLLECTION_OPEN=FALSE or past an optional deadline.
 */
export function evaluateLaunchGates(configs: ConfigRecord[]): LaunchGateState {
  const map = new Map(configs.map((c) => [c.key, c]));
  const collectionOpenFlag = map.get('COLLECTION_OPEN')?.value !== 'FALSE';
  const openSelfRegistrationFlag = false; // Restricted to the 59-student class roster
  const retentionApproved = map.get('RETENTION_POLICY_APPROVED')?.value !== 'FALSE';
  const activeConsentVersion = (map.get('ACTIVE_CONSENT_VERSION')?.value || 'CLASS-2025-V1').trim();
  const consentIsDraft = activeConsentVersion.toUpperCase().includes('DRAFT');

  const deadlineCfg = map.get('EDIT_DEADLINE_UTC');
  let deadlineDate: Date | null = null;
  if (deadlineCfg?.timestampValue && !Number.isNaN(deadlineCfg.timestampValue.getTime())) {
    deadlineDate = deadlineCfg.timestampValue;
  } else if (deadlineCfg?.value && deadlineCfg.value.trim()) {
    const parsed = new Date(deadlineCfg.value.trim());
    if (!Number.isNaN(parsed.getTime())) {
      deadlineDate = parsed;
    }
  }
  const hasValidDeadline = Boolean(deadlineDate);
  const deadlinePassed = Boolean(deadlineDate && Date.now() > deadlineDate.getTime());

  const displayTimezone = map.get('DISPLAY_TIMEZONE')?.value || DEFAULT_DISPLAY_TIMEZONE;
  const rawSemester = (map.get('ACTIVE_SEMESTER')?.value || DEFAULT_ACTIVE_SEMESTER).trim().toUpperCase();
  const activeSemester: SemesterCode = (SEMESTER_OPTIONS as string[]).includes(rawSemester)
    ? (rawSemester as SemesterCode)
    : DEFAULT_ACTIVE_SEMESTER;
  const maxFileSizeMb = Number(map.get('MAX_FILE_SIZE_MB')?.value || '10') || 10;
  const provisionalResultFlag = (map.get('PROVISIONAL_RESULT_FLAG')?.value || 'TRUE') === 'TRUE';
  const commonPrefixVerified = map.get('COMMON_PREFIX_VERIFIED')?.value === 'TRUE';

  const blockingReasons: string[] = [];
  if (!collectionOpenFlag) {
    blockingReasons.push('Submissions are currently paused by the administrator.');
  }
  if (deadlinePassed) {
    blockingReasons.push('The optional submission deadline has passed — extend or clear it to reopen submissions.');
  }

  return {
    collectionOpenFlag,
    openSelfRegistrationFlag,
    retentionApproved,
    activeConsentVersion,
    consentIsDraft,
    deadlineDate,
    hasValidDeadline,
    deadlinePassed,
    displayTimezone,
    activeSemester,
    maxFileSizeMb,
    provisionalResultFlag,
    commonPrefixVerified,
    productionOpenForStudent: blockingReasons.length === 0,
    blockingReasons,
  };
}

/**
 * Email & register-number identity binding helpers (Section A).
 */
export function getEmailLocalPart(email: string): string {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '';
  return clean.slice(0, atIdx);
}

export function isApprovedCitEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@cit\.edu\.in$/.test(clean) && clean.endsWith(`@${REQUIRED_STUDENT_EMAIL_DOMAIN}`);
}

export function emailMatchesRegisterExact(email: string, registerNumberText: string): boolean {
  if (!isApprovedCitEmail(email)) return false;
  const reg = normalizeRegisterString(registerNumberText).toLowerCase();
  if (!reg) return false;
  return getEmailLocalPart(email) === reg;
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * commas inside quotes, and CRLF/LF line endings.
 * Preserves intentional whitespace inside quoted fields and throws on unclosed quotes.
 */
export function parseCsvText(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;

  // Strip optional UTF-8 BOM
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      fieldWasQuoted = true;
    } else if (ch === ',') {
      row.push(fieldWasQuoted ? field : field.trim());
      field = '';
      fieldWasQuoted = false;
    } else if (ch === '\r' && next === '\n') {
      row.push(fieldWasQuoted ? field : field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
      fieldWasQuoted = false;
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(fieldWasQuoted ? field : field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
      fieldWasQuoted = false;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quote detected.');
  }

  // Final field/row
  if (field.length > 0 || row.length > 0 || fieldWasQuoted) {
    row.push(fieldWasQuoted ? field : field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }

  return rows;
}

/**
 * Strict numeric validation for Grade Point, Semester III GPA, and CGPA.
 * Rejects out-of-range values like "65" — never auto-corrects, rounds, or clamps.
 */
export function parseAcademicDecimal(raw: string): {
  valid: boolean;
  value: number | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, value: null, error: 'Value is required.' };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return {
      valid: false,
      value: null,
      error: 'Enter a decimal number between 0.00 and 10.00 (digits and optional decimal point only).',
    };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, error: 'Enter a valid numeric value.' };
  }
  if (num < 0 || num > 10) {
    return {
      valid: false,
      value: null,
      error: `Value "${trimmed}" is outside 0.00–10.00. Enter the exact decimal value without omitting the decimal point.`,
    };
  }
  return { valid: true, value: num };
}

export const PENDING_ACADEMIC_MARKERS = ['NA', 'NR', 'PENDING'] as const;
export type PendingAcademicMarker = (typeof PENDING_ACADEMIC_MARKERS)[number];

export function isPendingAcademicMarker(raw: string | null | undefined): raw is PendingAcademicMarker {
  if (!raw) return false;
  const upper = raw.trim().toUpperCase();
  return (PENDING_ACADEMIC_MARKERS as readonly string[]).includes(upper);
}

/**
 * Validates Semester GPA and CGPA summary values.
 * Accepts either a strict decimal between 0.00 and 10.00 OR an explicit pending marker
 * (NA, NR, PENDING) for students whose earlier revaluation results are not announced yet.
 */
export function parseAcademicSummaryValue(raw: string): {
  valid: boolean;
  value: number | null;
  isPendingMarker: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      value: null,
      isPendingMarker: false,
      normalized: '',
      error: 'Enter 0.00–10.00, or type NA, NR, or PENDING if awaiting results.',
    };
  }
  const upper = trimmed.toUpperCase();
  if ((PENDING_ACADEMIC_MARKERS as readonly string[]).includes(upper)) {
    return {
      valid: true,
      value: null,
      isPendingMarker: true,
      normalized: upper,
    };
  }
  const numCheck = parseAcademicDecimal(trimmed);
  if (!numCheck.valid) {
    return {
      valid: false,
      value: null,
      isPendingMarker: false,
      normalized: trimmed,
      error: 'Enter 0.00–10.00, or type NA, NR, or PENDING if revaluation results are not announced yet.',
    };
  }
  return {
    valid: true,
    value: numCheck.value,
    isPendingMarker: false,
    normalized: trimmed,
  };
}

/**
 * Safely compares register numbers as exact strings — never parses as Number/parseInt.
 */
export function normalizeRegisterString(raw: string): string {
  return raw.replace(/\s+/g, '').trim();
}

export function isValidFirestoreId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function sanitizeAuditDocId(submissionId: string, fieldKey: string): string {
  const safeKey = fieldKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return `${submissionId}__${safeKey}`.slice(0, 128);
}

/**
 * Neutralizes spreadsheet formula injection prefixes per specification §11.13.
 */
export function sanitizeFormulaCell(raw: string | number | boolean | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  if (!str) return '';
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function isApprovedGrade(val: string): val is GradeValue {
  return (APPROVED_GRADES as string[]).includes(val);
}

export function isApprovedNonGradeCode(val: string): boolean {
  const upper = val.trim().toUpperCase();
  return (OFFICIAL_NON_GRADE_STATUS_ALLOWLIST as readonly string[]).includes(upper);
}

export function validateSubjectRow(
  row: EditableSubjectRow,
  master: SubjectMasterRecord | undefined
): string[] {
  const errors: string[] = [];
  if (!/^[A-Z0-9]{2,24}$/.test(row.courseCode.trim().toUpperCase())) {
    errors.push(`Course code "${row.courseCode}" must be 2–24 letters/digits.`);
    return errors;
  }

  // Fallback rules for student-added / multi-semester courses not yet in subject_master
  const allowedStatuses: ResultStatus[] = master
    ? master.allowedResultStatuses
    : ['GRADED', 'PRESENT', 'ATTENDED', 'NOT_ATTENDED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'];
  const gradePointRequired = master ? master.gradePointRequired : true;

  if (!row.resultStatus) {
    errors.push('Select a verified result status.');
    return errors;
  }

  const status = row.resultStatus as ResultStatus;
  if (!allowedStatuses.includes(status)) {
    errors.push(`Status "${status}" is not approved for ${row.courseCode}.`);
    return errors;
  }

  const hasGrade = row.verifiedGrade.trim().length > 0;
  const hasGp = row.verifiedGradePoint.trim().length > 0;
  const hasOfficialCode = row.officialStatusCode.trim().length > 0;

  if (status === 'GRADED' || status === 'ATTENDED') {
    if (!hasGrade) {
      errors.push('Select a verified grade.');
    } else if (!isApprovedGrade(row.verifiedGrade.trim())) {
      errors.push(`Grade "${row.verifiedGrade}" is not in the approved grade list.`);
    }

    if (gradePointRequired) {
      const gpCheck = parseAcademicDecimal(row.verifiedGradePoint);
      if (!gpCheck.valid) {
        errors.push(`Grade Point: ${gpCheck.error}`);
      }
    } else if (hasGp) {
      const gpCheck = parseAcademicDecimal(row.verifiedGradePoint);
      if (!gpCheck.valid) {
        errors.push(`Grade Point: ${gpCheck.error}`);
      }
    }
  } else if (status === 'PRESENT') {
    if (hasGrade || hasGp || hasOfficialCode) {
      errors.push('Human Values (PRESENT) must leave Grade, Grade Point, and Official Status Code blank.');
    }
  } else if (status === 'NOT_ATTENDED') {
    if (hasGrade || hasGp || hasOfficialCode) {
      errors.push('NOT_ATTENDED must leave Grade, Grade Point, and Official Status Code blank.');
    }
    if (!row.explicitlyConfirmed) {
      errors.push('Explicitly confirm that Modern Data to AI Ecosystem is not listed on your marksheet.');
    }
  } else if (status === 'ABSENT' || status === 'WITHDREW' || status === 'OTHER_OFFICIAL_STATUS') {
    if (hasGrade || hasGp) {
      errors.push(`Status ${status} must leave Grade and Grade Point blank (do not store AB/W/MP as grades).`);
    }
    if (!hasOfficialCode) {
      errors.push(`Enter the official status code (for example, ${status === 'ABSENT' ? 'AB' : status === 'WITHDREW' ? 'W' : 'MP or RA'}).`);
    } else if (status === 'OTHER_OFFICIAL_STATUS' && !isApprovedNonGradeCode(row.officialStatusCode)) {
      errors.push(`Official code "${row.officialStatusCode}" is not in the server allowlist (${OFFICIAL_NON_GRADE_STATUS_ALLOWLIST.join(', ')}).`);
    }
  }

  return errors;
}

export function validateFullSubmission(params: {
  subjects: EditableSubjectRow[];
  subjectMaster: SubjectMasterRecord[];
  semesterIiiGpa: string;
  cgpaUpToSemesterIii: string;
  identityConfirmed: boolean;
  humanValuesConfirmed: boolean;
  identityMismatchBlocking: boolean;
  consentAccepted: boolean;
  finalChecklistConfirmed: boolean;
}): SubmissionValidationResult {
  const errors: FieldValidationError[] = [];
  const subjectErrors: Record<string, string[]> = {};

  if (params.identityMismatchBlocking) {
    errors.push({
      field: 'identity',
      message: 'Extracted identity disagrees with your canonical roster record. Resolve the mismatch or upload your own marksheet before submitting.',
    });
  }

  if (!params.identityConfirmed) {
    errors.push({
      field: 'identityConfirmed',
      message: 'Confirm that the displayed roster name and register number belong to you.',
    });
  }

  const masterByCode = new Map(params.subjectMaster.map((m) => [m.courseCode, m]));

  for (const row of params.subjects) {
    const rowErrs = validateSubjectRow(row, masterByCode.get(row.courseCode));
    if (row.courseCode === '25MC21' && !params.humanValuesConfirmed) {
      rowErrs.push('Confirm your Human Values and Professional Ethics status.');
    }
    if (rowErrs.length > 0) {
      subjectErrors[row.courseCode] = rowErrs;
      errors.push({
        field: `subject_${row.courseCode}`,
        message: `${row.courseCode}: ${rowErrs[0]}`,
      });
    }
  }

  const gpaCheck = parseAcademicSummaryValue(params.semesterIiiGpa);
  if (!gpaCheck.valid) {
    errors.push({
      field: 'semesterIiiGpa',
      message: `Semester GPA: ${gpaCheck.error}`,
    });
  }

  const cgpaCheck = parseAcademicSummaryValue(params.cgpaUpToSemesterIii);
  if (!cgpaCheck.valid) {
    errors.push({
      field: 'cgpaUpToSemesterIii',
      message: `Cumulative CGPA: ${cgpaCheck.error}`,
    });
  }

  if (!params.finalChecklistConfirmed) {
    errors.push({
      field: 'finalChecklistConfirmed',
      message: 'Confirm that you reviewed every applicable subject, GPA, and manual CGPA value.',
    });
  }

  if (!params.consentAccepted) {
    errors.push({
      field: 'consentAccepted',
      message: 'Accept the active privacy and consent notice before submitting.',
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    subjectErrors,
  };
}

export interface FeedbackEvaluation {
  heading: string;
  message: string;
  isUSupport: boolean;
  nonGradeNote: string | null;
  passedAllNotice: string | null;
  bandLabel: string;
}

/**
 * Selects GPA feedback deterministically from verified numeric GPA and statuses.
 * Uses half-open intervals [lower, upper) with 10.00 included in top band.
 * Never rounds before band selection.
 */
export function evaluateGpaFeedback(
  verifiedGpaRaw: string,
  subjects: Array<{
    courseCode: string;
    courseName?: string;
    resultStatus: string;
    verifiedGrade: string;
    officialStatusCode?: string;
  }>,
  officialName: string
): FeedbackEvaluation | null {
  const summaryCheck = parseAcademicSummaryValue(verifiedGpaRaw);
  if (!summaryCheck.valid) return null;

  const firstName = officialName.trim().split(/\s+/)[0] || '';

  if (summaryCheck.isPendingMarker) {
    return {
      heading: firstName ? `Awaiting your official result, ${firstName}` : 'Awaiting official result',
      message: `Your GPA is safely recorded as ${summaryCheck.normalized} while earlier revaluation results are pending. You can submit a new revision anytime once the university announces the final score. Wishing you a peaceful holiday season.`,
      isUSupport: false,
      nonGradeNote: null,
      passedAllNotice: null,
      bandLabel: `GPA status: ${summaryCheck.normalized}`,
    };
  }

  const gpa = summaryCheck.value!;

  const uSubjects = subjects.filter(
    (s) =>
      (s.resultStatus === 'GRADED' || s.resultStatus === 'ATTENDED') &&
      s.verifiedGrade.trim().toUpperCase() === 'U'
  );

  const nonGradeSubjects = subjects.filter((s) =>
    s.resultStatus === 'ABSENT' ||
    s.resultStatus === 'WITHDREW' ||
    s.resultStatus === 'OTHER_OFFICIAL_STATUS'
  );

  const allApplicableResolved =
    subjects.length > 0 &&
    subjects.every((s) => {
      if (s.resultStatus === 'PRESENT' || s.resultStatus === 'NOT_ATTENDED') return true;
      if (s.resultStatus === 'GRADED' || s.resultStatus === 'ATTENDED') {
        return s.verifiedGrade.trim() !== '' && s.verifiedGrade.trim().toUpperCase() !== 'U';
      }
      return false;
    });

  const nonGradeNote =
    nonGradeSubjects.length > 0
      ? `Note: ${nonGradeSubjects
          .map((s) => `${s.courseCode} (${s.officialStatusCode || s.resultStatus})`)
          .join(', ')} is recorded as an official non-grade status and is not treated as a fail automatically.`
      : null;

  const passedAllNotice =
    uSubjects.length === 0 && nonGradeSubjects.length === 0 && allApplicableResolved
      ? 'Based on your verified entries, you passed all applicable courses.'
      : null;

  if (uSubjects.length > 0) {
    return {
      heading: firstName ? `Support note for ${firstName}` : 'Support note',
      message: U_GRADE_SUPPORT_MESSAGE,
      isUSupport: true,
      nonGradeNote,
      passedAllNotice: null,
      bandLabel: `Grade U recorded in ${uSubjects.map((s) => s.courseCode).join(', ')}`,
    };
  }

  const band =
    GPA_FEEDBACK_BANDS.find((b) =>
      b.maxInclusive ? gpa >= b.min && gpa <= b.max : gpa >= b.min && gpa < b.max
    ) || GPA_FEEDBACK_BANDS[GPA_FEEDBACK_BANDS.length - 1];

  const pool = band.variants && band.variants.length > 0 ? band.variants : [{ heading: band.heading, message: band.message }];
  const seedKey = `${officialName.trim().toLowerCase()}|${verifiedGpaRaw.trim()}`;
  let hash = 0;
  for (let i = 0; i < seedKey.length; i++) {
    hash = (hash * 31 + seedKey.charCodeAt(i)) >>> 0;
  }
  const chosen = pool[hash % pool.length];

  return {
    heading: firstName ? `${chosen.heading}, ${firstName}` : chosen.heading,
    message: chosen.message,
    isUSupport: false,
    nonGradeNote,
    passedAllNotice,
    bandLabel: `Verified GPA band: ${band.min.toFixed(2)} – ${band.max.toFixed(2)}`,
  };
}

function stableStringify(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((obj as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

export async function computeCanonicalPayloadSha256(payload: unknown): Promise<string> {
  const canonical = stableStringify(payload);
  const bytes = new TextEncoder().encode(canonical);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatUtcInTimezone(
  date: Date | null | undefined,
  timeZone: string = DEFAULT_DISPLAY_TIMEZONE
): string {
  if (!date || Number.isNaN(date.getTime())) return 'Pending admin approval';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + (timeZone === 'Asia/Kolkata' ? ' IST' : ` (${timeZone})`);
  } catch {
    return date.toISOString();
  }
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function identityStringsMatch(rosterValue: string, ocrValue: string, isRegister: boolean): boolean {
  if (!ocrValue.trim()) return true; // Missing OCR is a review note, not an explicit conflict
  if (isRegister) {
    return normalizeRegisterString(rosterValue).toUpperCase() === normalizeRegisterString(ocrValue).toUpperCase();
  }
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const a = norm(rosterValue);
  const b = norm(ocrValue);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const tokensA = new Set(a.split(' '));
  const tokensB = b.split(' ');
  const overlap = tokensB.filter((t) => tokensA.has(t)).length;
  return overlap >= Math.min(tokensA.size, tokensB.length) && overlap > 0;
}
