export type AdminRole = 'SUPER_ADMIN' | 'RESULT_ADMIN' | 'READ_ONLY_ADMIN';

export type IdentityStatus = 'UNLINKED' | 'ACTIVE' | 'SUSPENDED' | 'EXCEPTION_REVIEW';

export type SemesterCode = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII' | 'VIII' | 'IX' | 'X';

export type CourseType = 'REGULAR' | 'HUMAN_VALUES' | 'OPTIONAL';

export type GradeValue = 'S' | 'A+' | 'A' | 'B+' | 'B' | 'C+' | 'C' | 'U';

export type ResultStatus =
  | 'GRADED'
  | 'PRESENT'
  | 'ATTENDED'
  | 'NOT_ATTENDED'
  | 'ABSENT'
  | 'WITHDREW'
  | 'OTHER_OFFICIAL_STATUS';

export type ExtractionMethod = 'PDF_TEXT' | 'TESSERACT' | 'MANUAL' | 'CARRIED_FORWARD';

export type SubjectReviewState = 'CONFIRMED' | 'CORRECTED' | 'MANUAL_ENTRY' | 'NOT_APPLICABLE';

export type AuditReviewState = 'CONFIRMED' | 'CORRECTED' | 'MANUAL_ENTRY' | 'LOW_CONFIDENCE';

export type SubmissionType = 'STUDENT_INITIAL' | 'STUDENT_REVISION' | 'ADMIN_CORRECTION';

export type SubmissionState = 'PENDING' | 'COMMITTED' | 'REJECTED' | 'ABANDONED';

export type WriteState = 'STAGED' | 'READY';

export type UnmatchedDisposition = 'STUDENT_REVIEWED' | 'ADMIN_REVIEW' | 'UNRESOLVED';

export interface ConfigRecord {
  key: string;
  value: string;
  timestampValue?: Date | null;
  updatedAtUtc: Date | null;
  updatedBySub: string;
  description: string;
}

export interface RosterRecord {
  registerNumberText: string;
  officialName: string;
  collegeEmailLowercase: string;
  googleSub: string;
  active: boolean;
  identityStatus: IdentityStatus;
  registerFormatException: boolean;
  exceptionReason: string;
  linkedAtUtc?: Date | null;
  updatedAtUtc: Date | null;
  updatedBySub: string;
  isSyntheticSample?: boolean;
}

export interface SubjectMasterRecord {
  courseCode: string;
  officialCourseName: string;
  courseType: CourseType;
  activeForCollection: boolean;
  officialCredits: string;
  allowedResultStatuses: ResultStatus[];
  allowedGrades: GradeValue[];
  gradePointRequired: boolean;
  masterVersion: string;
  semester?: SemesterCode | 'ALL';
  updatedAtUtc?: Date | null;
  updatedBySub?: string;
}

export interface AdminAllowlistRecord {
  id: string;
  googleSub: string;
  emailLowercase: string;
  role: AdminRole;
  active: boolean;
  permissionScope: string;
  addedAtUtc: Date | null;
  addedBySub: string;
}

export interface SubmissionHistoryRecord {
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  verifiedEmail: string;
  revisionNo: number;
  submissionType: SubmissionType;
  supersedesSubmissionId: string;
  submissionState: SubmissionState;
  payloadSha256: string;
  createdAtUtc: Date | null;
  committedAtUtc?: Date | null;
  schemaVersion: string;
  provisionalResultFlag: boolean;
  semester?: SemesterCode;
  isSyntheticSample?: boolean;
}

export interface SubjectResultRecord {
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  courseCode: string;
  courseNameSnapshot: string;
  resultStatus: ResultStatus;
  officialStatusCode: string;
  verifiedGrade: string;
  verifiedGradePoint: string;
  ocrGrade: string;
  ocrGradePoint: string;
  extractionMethod: ExtractionMethod;
  reviewState: SubjectReviewState;
  writeState: WriteState;
  isSyntheticSample?: boolean;
}

export interface SemesterSummaryRecord {
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  semester: SemesterCode;
  semesterIiiGpa: string;
  cgpaUpToSemesterIii: string;
  finalConfirmation: boolean;
  writeState: WriteState;
  isSyntheticSample?: boolean;
}

export interface OcrAuditRecord {
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  fieldKey: string;
  courseCode: string;
  originalOcrValue: string;
  normalizedOcrValue: string;
  finalVerifiedValue: string;
  wasCorrected: boolean;
  confidence: string;
  extractionMethod: ExtractionMethod;
  reviewState: AuditReviewState;
  writeState: WriteState;
  isSyntheticSample?: boolean;
}

export interface UnmatchedCourseRecord {
  docId?: string;
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  rawCourseCode: string;
  normalizedCourseCode: string;
  rawCourseName: string;
  rawGrade: string;
  rawGradePoint: string;
  pageNumber: number;
  extractionMethod: ExtractionMethod;
  confidence: string;
  disposition: UnmatchedDisposition;
  writeState: WriteState;
  isSyntheticSample?: boolean;
}

export interface ConsentRecord {
  submissionId: string;
  registerNumberText: string;
  studentUid: string;
  noticeVersion: string;
  accepted: boolean;
  acceptedAtUtc: Date | null;
  writeState: WriteState;
  isSyntheticSample?: boolean;
}

export interface AdminCorrectionRecord {
  correctionId: string;
  oldSubmissionId: string;
  newSubmissionId: string;
  registerNumberText: string;
  fieldKey: string;
  previousValue: string;
  correctedValue: string;
  reason: string;
  adminGoogleSub: string;
  adminEmail: string;
  createdAtUtc: Date | null;
  writeState: WriteState;
}

export interface EditableSubjectRow {
  courseCode: string;
  courseName: string;
  courseType: CourseType;
  resultStatus: ResultStatus | '';
  officialStatusCode: string;
  verifiedGrade: string;
  verifiedGradePoint: string;
  ocrGrade: string;
  ocrGradePoint: string;
  ocrRawCode: string;
  ocrConfidence: string;
  extractionMethod: ExtractionMethod;
  lowConfidenceReason: string;
  detectedInDoc: boolean;
  explicitlyConfirmed: boolean;
  hasFootnoteAsterisk?: boolean;
}

export interface ExtractedDocumentResult {
  sourceLabel: string;
  method: ExtractionMethod;
  pageCount: number;
  textLayerUsable: boolean;
  otherTenCoursesFoundReliably: boolean;
  extractedName: string;
  extractedNameConfidence: string;
  extractedRegisterNumber: string;
  extractedRegisterConfidence: string;
  extractedGpa: string;
  extractedGpaRaw: string;
  extractedGpaConfidence: string;
  subjects: EditableSubjectRow[];
  unmatchedCourses: Array<{
    rawCourseCode: string;
    normalizedCourseCode: string;
    rawCourseName: string;
    rawGrade: string;
    rawGradePoint: string;
    pageNumber: number;
    extractionMethod: ExtractionMethod;
    confidence: string;
  }>;
  warnings: string[];
  rawLinesPreview: string[];
  hasAsteriskFootnote?: boolean;
  ocrStats?: {
    skewAngleDeg: number;
    passesRun: number;
    pass1Confidence?: number;
    pass2Confidence?: number;
    matchedFromPass2?: number;
  };
}

export interface LatestStudentSnapshot {
  history: SubmissionHistoryRecord;
  summary: SemesterSummaryRecord | null;
  subjects: SubjectResultRecord[];
  audits: OcrAuditRecord[];
  unmatched: UnmatchedCourseRecord[];
  consent: ConsentRecord | null;
}

export interface DerivedFinalResultRow {
  roster: RosterRecord;
  semester?: SemesterCode;
  submissionStateLabel: 'SUBMITTED' | 'NOT_SUBMITTED' | 'PENDING_REVIEW';
  latest: SubmissionHistoryRecord | null;
  summary: SemesterSummaryRecord | null;
  subjects: SubjectResultRecord[];
  audits: OcrAuditRecord[];
  unmatched: UnmatchedCourseRecord[];
  revisionCount: number;
  hasCorrectedFields: boolean;
  hasLowConfidenceFields: boolean;
  hasUnmatchedCourses: boolean;
  hasUGrade: boolean;
  hasNonGradeStatus: boolean;
}
