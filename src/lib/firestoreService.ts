import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  Query,
  query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  APPROVED_GRADES,
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_ACTIVE_SEMESTER,
  DEFAULT_CONFIG_SEED,
  DEFAULT_CONSENT_VERSION,
  DEFAULT_SUBJECT_MASTER,
  DEFAULT_SUBJECT_MASTER_VERSION,
  REQUIRED_STUDENT_EMAIL_DOMAIN,
  SCHEMA_VERSION,
  SEMESTER_OPTIONS,
  SYNTHETIC_SAMPLE_ROSTER,
} from '../data/specConstants';
import {
  EXCLUDED_ROLL_NUMBER,
  OFFICIAL_BATCH_2025_ROSTER,
} from '../data/officialBatchRoster';
import {
  AdminAllowlistRecord,
  AdminCorrectionRecord,
  AdminRole,
  ConfigRecord,
  DerivedFinalResultRow,
  EditableSubjectRow,
  LatestStudentSnapshot,
  OcrAuditRecord,
  RosterRecord,
  SemesterCode,
  SemesterSummaryRecord,
  SubjectMasterRecord,
  SubjectResultRecord,
  SubmissionHistoryRecord,
  UnmatchedCourseRecord,
  UnmatchedDisposition,
} from '../types/domain';
import {
  auth,
  db,
  getFirestoreErrorMessage,
  handleFirestoreError,
  isTransientFirestoreError,
  OperationType,
} from './firebase';
import {
  computeCanonicalPayloadSha256,
  emailMatchesRegisterExact,
  generateUuid,
  getEmailLocalPart,
  isApprovedCitEmail,
  normalizeRegisterString,
  parseCsvText,
  sanitizeAuditDocId,
} from './validation';

function toDateOrNull(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (val instanceof Timestamp) return val.toDate();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate();
  }
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Deterministic cursor-based pagination helper replacing flat document caps.
 * Uses documentId() so no extra composite Firestore index is required.
 */
async function fetchAllDocsPaginated(
  collectionName: string,
  pageSize = 250
): Promise<QueryDocumentSnapshot[]> {
  const all: QueryDocumentSnapshot[] = [];
  let cursor: QueryDocumentSnapshot | null = null;

  for (let page = 0; page < 40; page++) {
    const q: Query<DocumentData> = cursor
      ? query(collection(db, collectionName), orderBy(documentId()), startAfter(cursor), limit(pageSize))
      : query(collection(db, collectionName), orderBy(documentId()), limit(pageSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;
    all.push(...snap.docs);
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }

  return all;
}

class AdminRevisionError extends Error {}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTransientRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientFirestoreError(err)) {
        throw err;
      }
      await sleep(250 * Math.pow(2, attempt - 1));
    }
  }
  throw lastErr;
}

/**
 * Commits 2-doc staging batches sequentially with transient retry backoff to stay
 * safely below Firestore's per-batch rule lookup limit and avoid write contention
 * against the parent submission_history document on flaky mobile networks.
 */
async function commitStagedWritesSequentially(
  items: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }>,
  batchSize = 2
): Promise<void> {
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    await withTransientRetry(async () => {
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.set(item.ref, item.data);
      }
      await batch.commit();
    });
  }
}

async function checkDocsExistChunked(
  items: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }>,
  chunkSize = 4
) {
  const results = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const slice = items.slice(i, i + chunkSize);
    const chunkSnaps = await Promise.all(
      slice.map((item) => withTransientRetry(() => getDoc(item.ref)))
    );
    results.push(...chunkSnaps);
  }
  return results;
}

export interface ResolvedAccess {
  user: User;
  adminRole: AdminRole | null;
  isBootstrapAdmin: boolean;
  roster: RosterRecord | null;
  eligibilityMessage: string | null;
}

/**
 * Strictly enforces pre-imported roster identity authority:
 * - Bootstrap admin (kathiravanapm24@gmail.com) and active allowlisted admins retain console access.
 * - Students MUST sign in with a verified @cit.edu.in Google account whose email local-part
 *   matches registerNumberText EXACTLY against an active pre-imported roster row.
 * - Atomic 1-to-1 lock document (/roster_uid_locks/{uid}) ensures one Google account per student
 *   and one student per Google account. Self-registration is disabled.
 */
export async function resolveUserAccess(user: User): Promise<ResolvedAccess> {
  const emailLower = (user.email || '').trim().toLowerCase();
  const isBootstrap = Boolean(user.emailVerified && emailLower === BOOTSTRAP_ADMIN_EMAIL.toLowerCase());

  let adminRole: AdminRole | null = isBootstrap ? 'SUPER_ADMIN' : null;
  if (!adminRole) {
    try {
      const adminSnap = await getDoc(doc(db, 'admin_allowlist', user.uid));
      if (adminSnap.exists()) {
        const d = adminSnap.data();
        if (d.active === true && (d.role === 'SUPER_ADMIN' || d.role === 'RESULT_ADMIN' || d.role === 'READ_ONLY_ADMIN')) {
          adminRole = d.role as AdminRole;
        }
      }
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        console.warn('Transient error checking admin allowlist:', err);
      }
    }
  }

  let roster: RosterRecord | null = null;
  let eligibilityMessage: string | null = null;

  if (!user.emailVerified || !emailLower) {
    return {
      user,
      adminRole,
      isBootstrapAdmin: isBootstrap,
      roster: null,
      eligibilityMessage: 'Sign in with a verified Google account.',
    };
  }

  if (!isApprovedCitEmail(emailLower)) {
    return {
      user,
      adminRole,
      isBootstrapAdmin: isBootstrap,
      roster: null,
      eligibilityMessage: isBootstrap || adminRole
        ? null
        : `Only verified @${REQUIRED_STUDENT_EMAIL_DOMAIN} college Google accounts can access student submissions.`,
    };
  }

  const emailLocal = getEmailLocalPart(emailLower);

  try {
    // 1. Check 1-to-1 UID lock first
    const lockSnap = await getDoc(doc(db, 'roster_uid_locks', user.uid));
    if (lockSnap.exists()) {
      const lockedReg = normalizeRegisterString(String(lockSnap.data().registerNumberText || ''));
      if (!emailMatchesRegisterExact(emailLower, lockedReg)) {
        return {
          user,
          adminRole,
          isBootstrapAdmin: isBootstrap,
          roster: null,
          eligibilityMessage: 'This Google account is already linked to a different register number. Contact the administrator.',
        };
      }
      const rSnap = await getDoc(doc(db, 'roster', lockedReg));
      if (rSnap.exists()) {
        roster = mapRosterDoc(rSnap.data());
      } else {
        eligibilityMessage = 'Your linked roster record could not be found. Contact your faculty coordinator.';
      }
    } else if (emailLocal && /^[a-zA-Z0-9_-]{4,32}$/.test(emailLocal)) {
      // 2. Look up pre-imported roster row directly by exact email local-part == registerNumberText
      const rosterRef = doc(db, 'roster', emailLocal);
      const rosterSnap = await getDoc(rosterRef);
      if (rosterSnap.exists()) {
        const candidate = mapRosterDoc(rosterSnap.data());
        if (candidate.collegeEmailLowercase !== emailLower) {
          eligibilityMessage = `The email ${emailLower} does not match the approved college email on file for ${emailLocal}.`;
        } else if (candidate.googleSub && candidate.googleSub !== user.uid) {
          eligibilityMessage = 'This register number is already linked to another Google account. Contact your faculty coordinator.';
        } else if (candidate.active && candidate.identityStatus === 'UNLINKED' && candidate.googleSub === '') {
          // Atomically claim the pre-imported row AND create the immutable 1-to-1 UID lock
          await runTransaction(db, async (tx) => {
            const freshRoster = await tx.get(rosterRef);
            const lockRef = doc(db, 'roster_uid_locks', user.uid);
            const freshLock = await tx.get(lockRef);

            if (freshLock.exists()) {
              throw new Error('This Google account is already linked to a student record.');
            }
            if (!freshRoster.exists()) {
              throw new Error('No pre-imported roster record matches your register number.');
            }
            const cur = freshRoster.data();
            if (cur.googleSub && cur.googleSub !== user.uid) {
              throw new Error('This register number is already linked to a different Google account.');
            }
            if (cur.active !== true || cur.identityStatus !== 'UNLINKED') {
              throw new Error('Your roster record is not available for linking. Contact your coordinator.');
            }

            tx.set(lockRef, {
              googleSub: user.uid,
              registerNumberText: candidate.registerNumberText,
              emailLowercase: emailLower,
              linkedAtUtc: serverTimestamp(),
            });

            tx.update(rosterRef, {
              googleSub: user.uid,
              identityStatus: 'ACTIVE',
              linkedAtUtc: serverTimestamp(),
              updatedAtUtc: serverTimestamp(),
              updatedBySub: user.uid,
            });
          });
          roster = {
            ...candidate,
            googleSub: user.uid,
            identityStatus: 'ACTIVE',
            linkedAtUtc: new Date(),
          };
        } else {
          if (candidate.active && candidate.identityStatus === 'ACTIVE' && candidate.googleSub === user.uid) {
            // Self-heal missing 1-to-1 UID lock if roster row was already ACTIVE for this UID
            await setDoc(doc(db, 'roster_uid_locks', user.uid), {
              googleSub: user.uid,
              registerNumberText: candidate.registerNumberText,
              emailLowercase: emailLower,
              linkedAtUtc: serverTimestamp(),
            });
          }
          roster = candidate;
        }
      } else {
        const officialMatch =
          emailLocal !== EXCLUDED_ROLL_NUMBER
            ? OFFICIAL_BATCH_2025_ROSTER.find((entry) => entry.registerNumberText === emailLocal)
            : undefined;

        if (officialMatch && officialMatch.collegeEmailLowercase === emailLower) {
          const lockRef = doc(db, 'roster_uid_locks', user.uid);
          const activated = await runTransaction(db, async (tx) => {
            const [freshRoster, freshLock] = await Promise.all([tx.get(rosterRef), tx.get(lockRef)]);
            if (freshLock.exists()) {
              throw new Error('This Google account is already linked to a student record.');
            }
            if (freshRoster.exists()) {
              const cur = freshRoster.data();
              if (cur.googleSub && cur.googleSub !== user.uid) {
                throw new Error('This register number is already linked to a different Google account.');
              }
              if (cur.active !== true || cur.identityStatus !== 'UNLINKED') {
                throw new Error('Your roster record is not available for linking. Contact your coordinator.');
              }
              tx.set(lockRef, {
                googleSub: user.uid,
                registerNumberText: officialMatch.registerNumberText,
                emailLowercase: emailLower,
                linkedAtUtc: serverTimestamp(),
              });
              tx.update(rosterRef, {
                googleSub: user.uid,
                identityStatus: 'ACTIVE',
                linkedAtUtc: serverTimestamp(),
                updatedAtUtc: serverTimestamp(),
                updatedBySub: user.uid,
              });
              return mapRosterDoc({
                ...cur,
                googleSub: user.uid,
                identityStatus: 'ACTIVE',
              });
            }

            tx.set(lockRef, {
              googleSub: user.uid,
              registerNumberText: officialMatch.registerNumberText,
              emailLowercase: emailLower,
              linkedAtUtc: serverTimestamp(),
            });
            tx.set(rosterRef, {
              registerNumberText: officialMatch.registerNumberText,
              officialName: officialMatch.officialName,
              collegeEmailLowercase: officialMatch.collegeEmailLowercase,
              googleSub: user.uid,
              active: true,
              identityStatus: 'ACTIVE',
              registerFormatException: false,
              exceptionReason: '',
              linkedAtUtc: serverTimestamp(),
              updatedAtUtc: serverTimestamp(),
              updatedBySub: user.uid,
              isSyntheticSample: false,
            });
            return {
              registerNumberText: officialMatch.registerNumberText,
              officialName: officialMatch.officialName,
              collegeEmailLowercase: officialMatch.collegeEmailLowercase,
              googleSub: user.uid,
              active: true,
              identityStatus: 'ACTIVE' as const,
              registerFormatException: false,
              exceptionReason: '',
              linkedAtUtc: new Date(),
              updatedAtUtc: new Date(),
              updatedBySub: user.uid,
              isSyntheticSample: false,
            };
          });
          roster = activated;
        } else if (!adminRole) {
          eligibilityMessage = `No approved roster entry matches register number "${emailLocal}" (${emailLower}). Self-registration is disabled; contact your faculty coordinator if your entry is missing.`;
        }
      }
    }
  } catch (err) {
    eligibilityMessage = getFirestoreErrorMessage(err, 'Unable to verify your roster record.');
  }

  if (roster) {
    if (!roster.active || roster.identityStatus === 'SUSPENDED') {
      eligibilityMessage = 'Your roster entry is currently inactive or suspended. Contact your faculty coordinator.';
    } else if (roster.identityStatus === 'EXCEPTION_REVIEW') {
      eligibilityMessage = 'Your account is flagged for identity review. Contact the administrator before submitting.';
    } else if (roster.googleSub && roster.googleSub !== user.uid) {
      eligibilityMessage = 'This roster record is linked to another Google account.';
    }
  }

  return {
    user,
    adminRole,
    isBootstrapAdmin: isBootstrap,
    roster,
    eligibilityMessage,
  };
}

function mapRosterDoc(d: Record<string, unknown>): RosterRecord {
  return {
    registerNumberText: String(d.registerNumberText || ''),
    officialName: String(d.officialName || ''),
    collegeEmailLowercase: String(d.collegeEmailLowercase || ''),
    googleSub: String(d.googleSub || ''),
    active: Boolean(d.active),
    identityStatus: (d.identityStatus as RosterRecord['identityStatus']) || 'UNLINKED',
    registerFormatException: Boolean(d.registerFormatException),
    exceptionReason: String(d.exceptionReason || ''),
    linkedAtUtc: toDateOrNull(d.linkedAtUtc),
    updatedAtUtc: toDateOrNull(d.updatedAtUtc),
    updatedBySub: String(d.updatedBySub || ''),
    isSyntheticSample: Boolean(d.isSyntheticSample),
  };
}

function mapConfigDoc(d: Record<string, unknown>): ConfigRecord {
  return {
    key: String(d.key || ''),
    value: String(d.value || ''),
    timestampValue: toDateOrNull(d.timestampValue),
    updatedAtUtc: toDateOrNull(d.updatedAtUtc),
    updatedBySub: String(d.updatedBySub || ''),
    description: String(d.description || ''),
  };
}

function mapSubjectMasterDoc(d: Record<string, unknown>): SubjectMasterRecord {
  return {
    courseCode: String(d.courseCode || ''),
    officialCourseName: String(d.officialCourseName || ''),
    courseType: (d.courseType as SubjectMasterRecord['courseType']) || 'REGULAR',
    activeForCollection: Boolean(d.activeForCollection),
    officialCredits: String(d.officialCredits || ''),
    allowedResultStatuses: Array.isArray(d.allowedResultStatuses) ? (d.allowedResultStatuses as SubjectMasterRecord['allowedResultStatuses']) : [],
    allowedGrades: Array.isArray(d.allowedGrades) ? (d.allowedGrades as SubjectMasterRecord['allowedGrades']) : [],
    gradePointRequired: Boolean(d.gradePointRequired),
    masterVersion: String(d.masterVersion || ''),
    semester: (d.semester as SubjectMasterRecord['semester']) || 'ALL',
    updatedAtUtc: toDateOrNull(d.updatedAtUtc),
    updatedBySub: String(d.updatedBySub || ''),
  };
}

function mapHistoryDoc(d: Record<string, unknown>): SubmissionHistoryRecord {
  return {
    submissionId: String(d.submissionId || ''),
    registerNumberText: String(d.registerNumberText || ''),
    studentUid: String(d.studentUid || ''),
    verifiedEmail: String(d.verifiedEmail || ''),
    revisionNo: Number(d.revisionNo || 0),
    submissionType: (d.submissionType as SubmissionHistoryRecord['submissionType']) || 'STUDENT_INITIAL',
    supersedesSubmissionId: String(d.supersedesSubmissionId || ''),
    submissionState: (d.submissionState as SubmissionHistoryRecord['submissionState']) || 'PENDING',
    payloadSha256: String(d.payloadSha256 || ''),
    createdAtUtc: toDateOrNull(d.createdAtUtc),
    committedAtUtc: toDateOrNull(d.committedAtUtc),
    schemaVersion: String(d.schemaVersion || SCHEMA_VERSION),
    provisionalResultFlag: Boolean(d.provisionalResultFlag),
    semester: typeof d.semester === 'string' && d.semester ? (d.semester as SemesterCode) : undefined,
    isSyntheticSample: Boolean(d.isSyntheticSample),
  };
}

export async function fetchConfigs(): Promise<ConfigRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'config'), limit(50)));
    if (snap.empty) {
      // Strictly default CLOSED when configuration docs are missing
      return DEFAULT_CONFIG_SEED.map((c) => ({
        key: c.key,
        value: c.value,
        timestampValue: c.isDeadline && c.value ? new Date(c.value) : null,
        updatedAtUtc: null,
        updatedBySub: '',
        description: c.description,
      }));
    }
    return snap.docs.map((d) => mapConfigDoc(d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'config');
  }
}

export async function fetchSubjectMaster(): Promise<SubjectMasterRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'subject_master'), limit(200)));
    if (snap.empty) return DEFAULT_SUBJECT_MASTER;
    const rows = snap.docs.map((d) => mapSubjectMasterDoc(d.data()));
    const order = new Map(DEFAULT_SUBJECT_MASTER.map((m, idx) => [m.courseCode, idx]));
    return rows.sort((a, b) => (order.get(a.courseCode) ?? 99) - (order.get(b.courseCode) ?? 99));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subject_master');
  }
}

export async function fetchStudentLatestSnapshot(
  studentUid: string
): Promise<{
  latest: LatestStudentSnapshot | null;
  latestBySemester: Partial<Record<SemesterCode, LatestStudentSnapshot>>;
  historyCount: number;
  allHistory: SubmissionHistoryRecord[];
}> {
  try {
    const [hSnap, sumSnap] = await Promise.all([
      getDocs(query(collection(db, 'submission_history'), where('studentUid', '==', studentUid), limit(200))),
      getDocs(query(collection(db, 'semester_summary'), where('studentUid', '==', studentUid), limit(200))),
    ]);

    const summaryBySub = new Map(
      sumSnap.docs.map((d) => [d.id, d.data() as SemesterSummaryRecord])
    );

    const histories = hSnap.docs
      .map((d) => {
        const mapped = mapHistoryDoc(d.data());
        const summarySem = summaryBySub.get(mapped.submissionId)?.semester;
        return {
          ...mapped,
          semester: mapped.semester || summarySem || DEFAULT_ACTIVE_SEMESTER,
        };
      })
      .sort((a, b) => {
        const revDiff = b.revisionNo - a.revisionNo;
        if (revDiff !== 0) return revDiff;
        const bt = b.committedAtUtc?.getTime() || b.createdAtUtc?.getTime() || 0;
        const at = a.committedAtUtc?.getTime() || a.createdAtUtc?.getTime() || 0;
        return bt - at;
      });

    const latestCommittedPerSemester = new Map<SemesterCode, SubmissionHistoryRecord>();
    for (const h of histories) {
      if (h.submissionState !== 'COMMITTED') continue;
      const sem = h.semester || DEFAULT_ACTIVE_SEMESTER;
      if (!latestCommittedPerSemester.has(sem)) {
        latestCommittedPerSemester.set(sem, h);
      }
    }

    if (latestCommittedPerSemester.size === 0) {
      return { latest: null, latestBySemester: {}, historyCount: histories.length, allHistory: histories };
    }

    const entries = await Promise.all(
      Array.from(latestCommittedPerSemester.entries()).map(async ([sem, hist]) => {
        const subId = hist.submissionId;
        const [subjSnap, auditSnap, unmatchedSnap, consentSnap] = await Promise.all([
          getDocs(query(collection(db, 'subject_results'), where('studentUid', '==', studentUid), where('submissionId', '==', subId), limit(40))),
          getDocs(query(collection(db, 'ocr_audit'), where('studentUid', '==', studentUid), where('submissionId', '==', subId), limit(120))),
          getDocs(query(collection(db, 'unmatched_courses'), where('studentUid', '==', studentUid), where('submissionId', '==', subId), limit(40))),
          getDoc(doc(db, 'consent_records', subId)),
        ]);
        const snap: LatestStudentSnapshot = {
          history: hist,
          summary: summaryBySub.get(subId) || null,
          subjects: subjSnap.docs.map((d) => d.data() as SubjectResultRecord),
          audits: auditSnap.docs.map((d) => d.data() as OcrAuditRecord),
          unmatched: unmatchedSnap.docs.map((d) => d.data() as UnmatchedCourseRecord),
          consent: consentSnap.exists()
            ? ({ ...consentSnap.data(), acceptedAtUtc: toDateOrNull(consentSnap.data().acceptedAtUtc) } as ConsentRecordInternal)
            : null,
        };
        return [sem, snap] as const;
      })
    );

    const latestBySemester: Partial<Record<SemesterCode, LatestStudentSnapshot>> = {};
    for (const [sem, snap] of entries) {
      latestBySemester[sem] = snap;
    }

    const mostRecentCommitted = histories.find((h) => h.submissionState === 'COMMITTED');
    const latest = mostRecentCommitted
      ? latestBySemester[mostRecentCommitted.semester || DEFAULT_ACTIVE_SEMESTER] || null
      : null;

    return {
      latest,
      latestBySemester,
      historyCount: histories.length,
      allHistory: histories,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'submission_history');
  }
}

type ConsentRecordInternal = NonNullable<LatestStudentSnapshot['consent']>;

export interface SubmissionCommitReceipt {
  status: 'COMMITTED';
  submissionId: string;
  revisionNo: number;
  committedAtUtc: Date;
  replayed: boolean;
}

export class SubmissionError extends Error {
  code: 'IDEMPOTENCY_CONFLICT' | 'STALE_BASE_SUBMISSION' | 'EDITING_CLOSED' | 'NOT_ELIGIBLE' | 'VALIDATION_FAILED' | 'NETWORK_PENDING';
  constructor(
    code: SubmissionError['code'],
    message: string
  ) {
    super(message);
    this.code = code;
  }
}

export interface SubmitStudentPayload {
  submissionId: string;
  baseSubmissionId: string | null;
  baseRevisionNo: number;
  roster: RosterRecord;
  subjects: EditableSubjectRow[];
  unmatchedCourses: Array<{
    rawCourseCode: string;
    normalizedCourseCode: string;
    rawCourseName: string;
    rawGrade: string;
    rawGradePoint: string;
    pageNumber: number;
    extractionMethod: EditableSubjectRow['extractionMethod'];
    confidence: string;
  }>;
  extractedIdentity: {
    name: string;
    nameConfidence: string;
    registerNumber: string;
    registerConfidence: string;
    gpaRaw: string;
    gpaConfidence: string;
  };
  semester: SemesterCode;
  semesterIiiGpa: string;
  cgpaUpToSemesterIii: string;
  consentVersion: string;
  provisionalResultFlag: boolean;
}

export async function submitStudentResultAtomically(
  payload: SubmitStudentPayload
): Promise<SubmissionCommitReceipt> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new SubmissionError('NOT_ELIGIBLE', 'Sign in with your @cit.edu.in Google account before submitting.');
  }

  const emailLower = (currentUser.email || '').toLowerCase();
  if (!emailMatchesRegisterExact(emailLower, payload.roster.registerNumberText)) {
    throw new SubmissionError(
      'NOT_ELIGIBLE',
      `Signed-in email (${emailLower}) must match ${payload.roster.registerNumberText}@${REQUIRED_STUDENT_EMAIL_DOMAIN}.`
    );
  }

  const canonicalHashInput = {
    registerNumberText: payload.roster.registerNumberText,
    baseSubmissionId: payload.baseSubmissionId || '',
    semester: payload.semester,
    semesterIiiGpa: payload.semesterIiiGpa.trim(),
    cgpaUpToSemesterIii: payload.cgpaUpToSemesterIii.trim(),
    consentVersion: payload.consentVersion,
    subjects: payload.subjects.map((s) => ({
      courseCode: s.courseCode,
      resultStatus: s.resultStatus,
      officialStatusCode: s.officialStatusCode.trim().toUpperCase(),
      verifiedGrade: s.verifiedGrade.trim(),
      verifiedGradePoint: s.verifiedGradePoint.trim(),
    })),
  };
  const payloadSha256 = await computeCanonicalPayloadSha256(canonicalHashInput);
  const nextRevisionNo = payload.baseRevisionNo + 1;
  const submissionType = payload.baseSubmissionId ? 'STUDENT_REVISION' : 'STUDENT_INITIAL';
  const sem: SemesterCode = payload.semester || DEFAULT_ACTIVE_SEMESTER;

  const historyRef = doc(db, 'submission_history', payload.submissionId);
  const slotId = `${payload.roster.registerNumberText}__s${sem}__r${nextRevisionNo}`;
  const slotRef = doc(db, 'roster', payload.roster.registerNumberText, 'revision_slots', slotId);

  let currentStep = 'preflight_config';
  try {
    // 1. Pre-flight idempotency, launch gate & concurrency check
    const [existingHistorySnap, openSnap, deadlineSnap, activeSemSnap] = await Promise.all([
      getDoc(historyRef),
      getDoc(doc(db, 'config', 'COLLECTION_OPEN')),
      getDoc(doc(db, 'config', 'EDIT_DEADLINE_UTC')),
      getDoc(doc(db, 'config', 'ACTIVE_SEMESTER')),
    ]);
    currentStep = 'preflight_slot';
    const slotSnap = await getDoc(slotRef);

    const serverActiveSem = activeSemSnap.exists()
      ? String(activeSemSnap.data().value || DEFAULT_ACTIVE_SEMESTER).trim().toUpperCase()
      : DEFAULT_ACTIVE_SEMESTER;
    if (serverActiveSem !== sem) {
      throw new SubmissionError(
        'EDITING_CLOSED',
        `Active collection semester is Semester ${serverActiveSem}. Refresh the page to load the current semester.`
      );
    }

    let alreadyStaged = false;
    if (existingHistorySnap.exists()) {
      const prev = mapHistoryDoc(existingHistorySnap.data());
      if (prev.payloadSha256 !== payloadSha256) {
        throw new SubmissionError(
          'IDEMPOTENCY_CONFLICT',
          'This Submission ID was already used with a different payload. Start a new revision before submitting.'
        );
      }
      if (prev.submissionState === 'COMMITTED') {
        return {
          status: 'COMMITTED',
          submissionId: prev.submissionId,
          revisionNo: prev.revisionNo,
          committedAtUtc: prev.committedAtUtc || new Date(),
          replayed: true,
        };
      }
      if (prev.submissionState === 'PENDING') {
        alreadyStaged = true;
      }
    }

    if (openSnap.exists() && openSnap.data().value === 'FALSE') {
      throw new SubmissionError(
        'EDITING_CLOSED',
        'Result collection is currently paused by the administrator.'
      );
    }
    const preDeadline = deadlineSnap.exists()
      ? toDateOrNull(deadlineSnap.data().timestampValue || deadlineSnap.data().value)
      : null;
    if (preDeadline && Date.now() > preDeadline.getTime()) {
      throw new SubmissionError(
        'EDITING_CLOSED',
        'The submission deadline has passed. Contact your administrator to reopen submissions or submit a correction.'
      );
    }
    if (slotSnap.exists() && slotSnap.data().submissionId !== payload.submissionId) {
      throw new SubmissionError(
        'STALE_BASE_SUBMISSION',
        'A newer revision has already been saved from another tab or by an administrator. Reload your latest record before submitting changes.'
      );
    }

    // 2. Build staged child documents (2-phase commit keeps Firestore rules under the 20-lookup batch limit)
    const stagedWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [
      {
        ref: doc(db, 'semester_summary', payload.submissionId),
        data: {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          semester: payload.semester || DEFAULT_ACTIVE_SEMESTER,
          semesterIiiGpa: payload.semesterIiiGpa.trim(),
          cgpaUpToSemesterIii: payload.cgpaUpToSemesterIii.trim(),
          finalConfirmation: true,
          writeState: 'STAGED',
        },
      },
      {
        ref: doc(db, 'consent_records', payload.submissionId),
        data: {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          noticeVersion: (payload.consentVersion.trim() || DEFAULT_CONSENT_VERSION).slice(0, 32),
          accepted: true,
          acceptedAtUtc: serverTimestamp(),
          writeState: 'STAGED',
        },
      },
    ];

    for (const row of payload.subjects) {
      const resDocId = `${payload.submissionId}__${row.courseCode}`;
      const gradeChanged = row.ocrGrade && row.ocrGrade !== row.verifiedGrade;
      const gpChanged = row.ocrGradePoint && row.ocrGradePoint !== row.verifiedGradePoint;
      const reviewState: SubjectResultRecord['reviewState'] =
        row.resultStatus === 'NOT_ATTENDED'
          ? 'NOT_APPLICABLE'
          : row.extractionMethod === 'MANUAL'
            ? 'MANUAL_ENTRY'
            : gradeChanged || gpChanged || (row.courseType === 'HUMAN_VALUES' && row.resultStatus !== 'PRESENT')
              ? 'CORRECTED'
              : 'CONFIRMED';

      stagedWrites.push({
        ref: doc(db, 'subject_results', resDocId),
        data: {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          courseCode: row.courseCode,
          courseNameSnapshot: row.courseName.slice(0, 160),
          resultStatus: row.resultStatus,
          officialStatusCode: row.officialStatusCode.trim().toUpperCase().slice(0, 24),
          verifiedGrade: row.verifiedGrade.trim().slice(0, 8),
          verifiedGradePoint: row.verifiedGradePoint.trim().slice(0, 16),
          ocrGrade: row.ocrGrade.slice(0, 24),
          ocrGradePoint: row.ocrGradePoint.slice(0, 24),
          extractionMethod: row.extractionMethod,
          reviewState,
          writeState: 'STAGED',
        },
      });

      if (row.courseType === 'HUMAN_VALUES') {
        const defaultVal = 'PRESENT';
        const corrected = row.resultStatus !== defaultVal;
        const fieldKey = `${row.courseCode}.STATUS`;
        stagedWrites.push({
          ref: doc(db, 'ocr_audit', sanitizeAuditDocId(payload.submissionId, fieldKey)),
          data: {
            submissionId: payload.submissionId,
            registerNumberText: payload.roster.registerNumberText,
            studentUid: currentUser.uid,
            fieldKey,
            courseCode: row.courseCode,
            originalOcrValue: defaultVal,
            normalizedOcrValue: defaultVal,
            finalVerifiedValue: row.resultStatus,
            wasCorrected: corrected,
            confidence: (row.ocrConfidence || '').slice(0, 16),
            extractionMethod: row.extractionMethod,
            reviewState: corrected ? 'CORRECTED' : 'CONFIRMED',
            writeState: 'STAGED',
          },
        });
      } else {
        const gradeKey = `${row.courseCode}.GRADE`;
        const gradeCorrected = Boolean(row.ocrGrade && row.ocrGrade !== row.verifiedGrade);
        stagedWrites.push({
          ref: doc(db, 'ocr_audit', sanitizeAuditDocId(payload.submissionId, gradeKey)),
          data: {
            submissionId: payload.submissionId,
            registerNumberText: payload.roster.registerNumberText,
            studentUid: currentUser.uid,
            fieldKey: gradeKey,
            courseCode: row.courseCode,
            originalOcrValue: (row.ocrGrade || '').slice(0, 200),
            normalizedOcrValue: (row.ocrGrade || '').slice(0, 200),
            finalVerifiedValue: (row.verifiedGrade || row.officialStatusCode || row.resultStatus).slice(0, 200),
            wasCorrected: gradeCorrected,
            confidence: (row.ocrConfidence || '').slice(0, 16),
            extractionMethod: row.extractionMethod,
            reviewState: gradeCorrected
              ? 'CORRECTED'
              : row.lowConfidenceReason
                ? 'LOW_CONFIDENCE'
                : row.extractionMethod === 'MANUAL'
                  ? 'MANUAL_ENTRY'
                  : 'CONFIRMED',
            writeState: 'STAGED',
          },
        });

        if (row.ocrGradePoint || row.verifiedGradePoint) {
          const gpKey = `${row.courseCode}.GRADE_POINT`;
          const gpCorrected = Boolean(row.ocrGradePoint && row.ocrGradePoint !== row.verifiedGradePoint);
          stagedWrites.push({
            ref: doc(db, 'ocr_audit', sanitizeAuditDocId(payload.submissionId, gpKey)),
            data: {
              submissionId: payload.submissionId,
              registerNumberText: payload.roster.registerNumberText,
              studentUid: currentUser.uid,
              fieldKey: gpKey,
              courseCode: row.courseCode,
              originalOcrValue: (row.ocrGradePoint || '').slice(0, 200),
              normalizedOcrValue: (row.ocrGradePoint || '').slice(0, 200),
              finalVerifiedValue: (row.verifiedGradePoint || '').slice(0, 200),
              wasCorrected: gpCorrected,
              confidence: (row.ocrConfidence || '').slice(0, 16),
              extractionMethod: row.extractionMethod,
              reviewState: gpCorrected
                ? 'CORRECTED'
                : row.extractionMethod === 'MANUAL'
                  ? 'MANUAL_ENTRY'
                  : 'CONFIRMED',
              writeState: 'STAGED',
            },
          });
        }
      }
    }

    const extraAudits = [
      {
        fieldKey: 'REGISTER_NUMBER',
        raw: payload.extractedIdentity.registerNumber,
        final: payload.roster.registerNumberText,
        conf: payload.extractedIdentity.registerConfidence,
      },
      {
        fieldKey: 'STUDENT_NAME',
        raw: payload.extractedIdentity.name,
        final: payload.roster.officialName,
        conf: payload.extractedIdentity.nameConfidence,
      },
      {
        fieldKey: 'SEMESTER_III_GPA',
        raw: payload.extractedIdentity.gpaRaw,
        final: payload.semesterIiiGpa.trim(),
        conf: payload.extractedIdentity.gpaConfidence,
      },
    ];
    for (const a of extraAudits) {
      const wasCorrected = Boolean(a.raw && a.raw !== a.final);
      stagedWrites.push({
        ref: doc(db, 'ocr_audit', sanitizeAuditDocId(payload.submissionId, a.fieldKey)),
        data: {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          fieldKey: a.fieldKey,
          courseCode: '',
          originalOcrValue: (a.raw || '').slice(0, 200),
          normalizedOcrValue: (a.raw || '').slice(0, 200),
          finalVerifiedValue: a.final.slice(0, 200),
          wasCorrected,
          confidence: (a.conf || '').slice(0, 16),
          extractionMethod: a.raw ? (payload.subjects[0]?.extractionMethod || 'PDF_TEXT') : 'MANUAL',
          reviewState: wasCorrected ? 'CORRECTED' : a.raw ? 'CONFIRMED' : 'MANUAL_ENTRY',
          writeState: 'STAGED',
        },
      });
    }

    payload.unmatchedCourses.slice(0, 20).forEach((u, idx) => {
      const uId = `${payload.submissionId}__u${idx + 1}`;
      stagedWrites.push({
        ref: doc(db, 'unmatched_courses', uId),
        data: {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          rawCourseCode: u.rawCourseCode.slice(0, 64),
          normalizedCourseCode: u.normalizedCourseCode.slice(0, 64),
          rawCourseName: u.rawCourseName.slice(0, 200),
          rawGrade: u.rawGrade.slice(0, 24),
          rawGradePoint: u.rawGradePoint.slice(0, 24),
          pageNumber: Math.min(50, Math.max(0, Math.trunc(Number(u.pageNumber) || 0))),
          extractionMethod: u.extractionMethod,
          confidence: u.confidence.slice(0, 16),
          disposition: 'ADMIN_REVIEW',
          writeState: 'STAGED',
        },
      });
    });

    // 3. Create PENDING history marker + stage child docs in 2-doc batches (<= 10 rule lookups/batch)
    if (!alreadyStaged) {
      currentStep = 'create_pending_history';
      await setDoc(historyRef, {
        submissionId: payload.submissionId,
        registerNumberText: payload.roster.registerNumberText,
        studentUid: currentUser.uid,
        verifiedEmail: emailLower,
        revisionNo: nextRevisionNo,
        submissionType,
        supersedesSubmissionId: payload.baseSubmissionId || '',
        submissionState: 'PENDING',
        payloadSha256,
        createdAtUtc: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
        provisionalResultFlag: payload.provisionalResultFlag,
        semester: sem,
      });
    }

    // On retry of a PENDING submission, check which child docs are missing and stage them idempotently
    let docsToStage = stagedWrites;
    let alreadyReadySet: Set<string> | null = null;
    if (alreadyStaged) {
      const checks = await checkDocsExistChunked(stagedWrites, 4);
      docsToStage = stagedWrites.filter((_, idx) => !checks[idx].exists());
      alreadyReadySet = new Set(
        stagedWrites
          .filter((_, idx) => checks[idx].exists() && checks[idx].data()?.writeState === 'READY')
          .map((item) => item.ref.path)
      );
    }

    if (docsToStage.length > 0) {
      currentStep = `stage_batches(${docsToStage.length})`;
      await commitStagedWritesSequentially(docsToStage, 2);
    }

    // 4. Atomic final commit transaction: writes revision slot + marks history COMMITTED + promotes STAGED -> READY (0 rule lookups for updates)
    currentStep = 'commit_transaction';
    const receipt = await runTransaction(db, async (tx) => {
      const txHistorySnap = await tx.get(historyRef);
      if (txHistorySnap.exists()) {
        const prev = mapHistoryDoc(txHistorySnap.data());
        if (prev.payloadSha256 !== payloadSha256) {
          throw new SubmissionError(
            'IDEMPOTENCY_CONFLICT',
            'This Submission ID was already used with a different payload. Start a new revision before submitting.'
          );
        }
        if (prev.submissionState === 'COMMITTED') {
          return {
            status: 'COMMITTED' as const,
            submissionId: prev.submissionId,
            revisionNo: prev.revisionNo,
            committedAtUtc: prev.committedAtUtc || new Date(),
            replayed: true,
          };
        }
      }

      const [txOpenSnap, txDeadlineSnap] = await Promise.all([
        tx.get(doc(db, 'config', 'COLLECTION_OPEN')),
        tx.get(doc(db, 'config', 'EDIT_DEADLINE_UTC')),
      ]);
      if (txOpenSnap.exists() && txOpenSnap.data().value === 'FALSE') {
        throw new SubmissionError(
          'EDITING_CLOSED',
          'Result collection is currently paused by the administrator.'
        );
      }
      const deadlineDate = txDeadlineSnap.exists()
        ? toDateOrNull(txDeadlineSnap.data().timestampValue || txDeadlineSnap.data().value)
        : null;
      if (deadlineDate && Date.now() > deadlineDate.getTime()) {
        throw new SubmissionError(
          'EDITING_CLOSED',
          'The submission deadline has passed. Contact your administrator to reopen submissions or submit a correction.'
        );
      }

      const txSlotSnap = await tx.get(slotRef);
      if (txSlotSnap.exists() && txSlotSnap.data().submissionId !== payload.submissionId) {
        throw new SubmissionError(
          'STALE_BASE_SUBMISSION',
          'A newer revision has already been saved from another tab or by an administrator. Reload your latest record before submitting changes.'
        );
      }

      tx.set(slotRef, {
        submissionId: payload.submissionId,
        registerNumberText: payload.roster.registerNumberText,
        studentUid: currentUser.uid,
        revisionNo: nextRevisionNo,
        semester: sem,
        committedAtUtc: serverTimestamp(),
      });

      if (txHistorySnap.exists()) {
        tx.update(historyRef, {
          submissionState: 'COMMITTED',
          committedAtUtc: serverTimestamp(),
        });
      } else {
        tx.set(historyRef, {
          submissionId: payload.submissionId,
          registerNumberText: payload.roster.registerNumberText,
          studentUid: currentUser.uid,
          verifiedEmail: emailLower,
          revisionNo: nextRevisionNo,
          submissionType,
          supersedesSubmissionId: payload.baseSubmissionId || '',
          submissionState: 'COMMITTED',
          payloadSha256,
          createdAtUtc: serverTimestamp(),
          committedAtUtc: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
          provisionalResultFlag: payload.provisionalResultFlag,
          semester: sem,
        });
      }

      for (const item of stagedWrites) {
        if (alreadyReadySet && alreadyReadySet.has(item.ref.path)) continue;
        tx.update(item.ref, { writeState: 'READY' });
      }

      return {
        status: 'COMMITTED' as const,
        submissionId: payload.submissionId,
        revisionNo: nextRevisionNo,
        committedAtUtc: new Date(),
        replayed: false,
      };
    });

    return receipt;
  } catch (err) {
    if (err instanceof SubmissionError) throw err;
    console.error('submitStudentResultAtomically failed:', err);
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      let gateClosed = false;
      try {
        const [recheckOpen, recheckDeadline] = await Promise.all([
          getDoc(doc(db, 'config', 'COLLECTION_OPEN')),
          getDoc(doc(db, 'config', 'EDIT_DEADLINE_UTC')),
        ]);
        const recheckDate = recheckDeadline.exists()
          ? toDateOrNull(recheckDeadline.data().timestampValue || recheckDeadline.data().value)
          : null;
        if (
          (recheckOpen.exists() && recheckOpen.data().value === 'FALSE') ||
          (recheckDate && Date.now() > recheckDate.getTime())
        ) {
          gateClosed = true;
        }
      } catch {
        // Ignore secondary read errors and fall through to NOT_ELIGIBLE classification
      }

      if (gateClosed) {
        throw new SubmissionError(
          'EDITING_CLOSED',
          'Result collection is closed or the submission deadline has passed.'
        );
      }
      throw new SubmissionError(
        'NOT_ELIGIBLE',
        `Permission denied at [${currentStep}]: ${msg}`
      );
    }
    const detailedReason = getFirestoreErrorMessage(
      err,
      'Submission could not be confirmed yet.'
    );
    throw new SubmissionError(
      'NETWORK_PENDING',
      `${detailedReason} Keep this tab open and retry safely using the same Submission ID.`
    );
  }
}

// ── Admin Operations ──────────────────────────────────────────────────────────

export async function bootstrapCoreConfigAndSubjects(adminUid: string): Promise<void> {
  const batch = writeBatch(db);
  for (const c of DEFAULT_CONFIG_SEED) {
    const data: Record<string, unknown> = {
      key: c.key,
      value: c.value,
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
      description: c.description,
    };
    if (c.isDeadline && c.value) {
      data.timestampValue = Timestamp.fromDate(new Date(c.value));
    }
    batch.set(doc(db, 'config', c.key), data);
  }
  for (const s of DEFAULT_SUBJECT_MASTER) {
    batch.set(doc(db, 'subject_master', s.courseCode), {
      ...s,
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'config/subject_master');
  }
}

export async function seedSyntheticSampleCohort(adminUid: string): Promise<void> {
  const batch = writeBatch(db);
  const sem: SemesterCode = 'III';

  let configSnap;
  let existingSnaps;
  try {
    configSnap = await getDocs(query(collection(db, 'config'), limit(1)));
    if (configSnap.empty) {
      await bootstrapCoreConfigAndSubjects(adminUid);
    }

    // Guard against overwriting any existing non-synthetic or linked roster row
    existingSnaps = await Promise.all(
      SYNTHETIC_SAMPLE_ROSTER.map((s) => getDoc(doc(db, 'roster', s.registerNumberText)))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'synthetic_seed_preflight');
  }
  let rosterWrites = 0;
  for (let i = 0; i < SYNTHETIC_SAMPLE_ROSTER.length; i++) {
    const s = SYNTHETIC_SAMPLE_ROSTER[i];
    const snap = existingSnaps[i];
    if (snap.exists()) {
      const existingData = snap.data();
      if (existingData.isSyntheticSample !== true || existingData.googleSub) {
        console.warn(`Skipping synthetic seed for ${s.registerNumberText}: non-synthetic or linked roster row exists.`);
        continue;
      }
    }
    batch.set(doc(db, 'roster', s.registerNumberText), {
      registerNumberText: s.registerNumberText,
      officialName: s.officialName,
      collegeEmailLowercase: s.collegeEmailLowercase,
      googleSub: '',
      active: true,
      identityStatus: 'UNLINKED',
      registerFormatException: s.registerFormatException,
      exceptionReason: s.exceptionReason,
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
      isSyntheticSample: true,
    });
    rosterWrites++;
  }
  if (rosterWrites > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'roster');
    }
  }

  const samples = [
    {
      reg: 'SYNTH9990001',
      email: 'synth9990001@cit.edu.in',
      subId: 'sample-sub-arjun-rev1',
      gpa: '8.92',
      cgpa: '8.64',
      grades: {
        '25DC12': { status: 'GRADED', g: 'A+', gp: '9', ocrG: 'A+', ocrGp: '9', m: 'PDF_TEXT' },
        '25DC13': { status: 'GRADED', g: 'A', gp: '8', ocrG: 'A', ocrGp: '8', m: 'PDF_TEXT' },
        '25DC21': { status: 'GRADED', g: 'S', gp: '10', ocrG: 'S', ocrGp: '10', m: 'PDF_TEXT' },
        '25DC22': { status: 'GRADED', g: 'S', gp: '10', ocrG: 'S', ocrGp: '10', m: 'PDF_TEXT' },
        '25DC32': { status: 'GRADED', g: 'A+', gp: '9', ocrG: 'A', ocrGp: '9', m: 'PDF_TEXT' },
        '25DC33': { status: 'GRADED', g: 'A', gp: '8', ocrG: 'A', ocrGp: '8', m: 'PDF_TEXT' },
        '25DC34': { status: 'GRADED', g: 'B+', gp: '7', ocrG: 'B+', ocrGp: '7', m: 'PDF_TEXT' },
        '25DSM311': { status: 'GRADED', g: 'A+', gp: '9', ocrG: 'A+', ocrGp: '9', m: 'PDF_TEXT' },
        '25DSM321': { status: 'GRADED', g: 'S', gp: '10', ocrG: 'S', ocrGp: '10', m: 'PDF_TEXT' },
        '25MC21': { status: 'PRESENT', g: '', gp: '', ocrG: '', ocrGp: '', m: 'PDF_TEXT' },
        '25SSOC01': { status: 'ATTENDED', g: 'A+', gp: '9', ocrG: 'A+', ocrGp: '9', m: 'PDF_TEXT' },
      } as Record<string, { status: string; g: string; gp: string; ocrG: string; ocrGp: string; m: string }>,
    },
    {
      reg: 'SYNTH9990002',
      email: 'synth9990002@cit.edu.in',
      subId: 'sample-sub-kavya-rev1',
      gpa: '7.18',
      cgpa: '7.55',
      grades: {
        '25DC12': { status: 'GRADED', g: 'B+', gp: '7', ocrG: 'B+', ocrGp: '7', m: 'TESSERACT' },
        '25DC13': { status: 'GRADED', g: 'U', gp: '0', ocrG: 'U', ocrGp: '0', m: 'TESSERACT' },
        '25DC21': { status: 'GRADED', g: 'A', gp: '8', ocrG: 'A', ocrGp: '8', m: 'TESSERACT' },
        '25DC22': { status: 'GRADED', g: 'A+', gp: '9', ocrG: 'A', ocrGp: '9', m: 'TESSERACT' },
        '25DC32': { status: 'GRADED', g: 'B', gp: '6.5', ocrG: '65', ocrGp: '65', m: 'TESSERACT' },
        '25DC33': { status: 'ABSENT', g: '', gp: '', ocrG: 'AB', ocrGp: '', m: 'TESSERACT' },
        '25DC34': { status: 'GRADED', g: 'B+', gp: '7', ocrG: 'B+', ocrGp: '7', m: 'TESSERACT' },
        '25DSM311': { status: 'GRADED', g: 'C+', gp: '5.5', ocrG: 'C+', ocrGp: '5.5', m: 'TESSERACT' },
        '25DSM321': { status: 'GRADED', g: 'A', gp: '8', ocrG: 'A', ocrGp: '8', m: 'TESSERACT' },
        '25MC21': { status: 'PRESENT', g: '', gp: '', ocrG: '', ocrGp: '', m: 'TESSERACT' },
        '25SSOC01': { status: 'NOT_ATTENDED', g: '', gp: '', ocrG: '', ocrGp: '', m: 'MANUAL' },
      } as Record<string, { status: string; g: string; gp: string; ocrG: string; ocrGp: string; m: string }>,
    },
  ];

  for (const s of samples) {
    const hash = await computeCanonicalPayloadSha256({ sample: s.subId, gpa: s.gpa, cgpa: s.cgpa });
    const b = writeBatch(db);
    b.set(doc(db, 'roster', s.reg, 'revision_slots', `${s.reg}__s${sem}__r1`), {
      submissionId: s.subId,
      registerNumberText: s.reg,
      studentUid: '',
      revisionNo: 1,
      semester: sem,
      committedAtUtc: serverTimestamp(),
      isSyntheticSample: true,
    });
    b.set(doc(db, 'submission_history', s.subId), {
      submissionId: s.subId,
      registerNumberText: s.reg,
      studentUid: '',
      verifiedEmail: s.email,
      revisionNo: 1,
      submissionType: 'ADMIN_CORRECTION',
      supersedesSubmissionId: '',
      submissionState: 'COMMITTED',
      payloadSha256: hash,
      createdAtUtc: serverTimestamp(),
      committedAtUtc: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
      provisionalResultFlag: true,
      semester: sem,
      isSyntheticSample: true,
    });
    b.set(doc(db, 'semester_summary', s.subId), {
      submissionId: s.subId,
      registerNumberText: s.reg,
      studentUid: '',
      semester: 'III',
      semesterIiiGpa: s.gpa,
      cgpaUpToSemesterIii: s.cgpa,
      finalConfirmation: true,
      writeState: 'READY',
      isSyntheticSample: true,
    });
    b.set(doc(db, 'consent_records', s.subId), {
      submissionId: s.subId,
      registerNumberText: s.reg,
      studentUid: '',
      noticeVersion: DEFAULT_CONSENT_VERSION,
      accepted: true,
      acceptedAtUtc: serverTimestamp(),
      writeState: 'READY',
      isSyntheticSample: true,
    });

    for (const m of DEFAULT_SUBJECT_MASTER) {
      const g = s.grades[m.courseCode];
      const corrected = Boolean(g.ocrG && g.ocrG !== g.g) || Boolean(g.ocrGp && g.ocrGp !== g.gp);
      b.set(doc(db, 'subject_results', `${s.subId}__${m.courseCode}`), {
        submissionId: s.subId,
        registerNumberText: s.reg,
        studentUid: '',
        courseCode: m.courseCode,
        courseNameSnapshot: m.officialCourseName,
        resultStatus: g.status,
        officialStatusCode: g.status === 'ABSENT' ? 'AB' : '',
        verifiedGrade: g.g,
        verifiedGradePoint: g.gp,
        ocrGrade: g.ocrG,
        ocrGradePoint: g.ocrGp,
        extractionMethod: g.m,
        reviewState: g.status === 'NOT_ATTENDED' ? 'NOT_APPLICABLE' : corrected ? 'CORRECTED' : 'CONFIRMED',
        writeState: 'READY',
        isSyntheticSample: true,
      });
      b.set(doc(db, 'ocr_audit', sanitizeAuditDocId(s.subId, `${m.courseCode}.GRADE`)), {
        submissionId: s.subId,
        registerNumberText: s.reg,
        studentUid: '',
        fieldKey: `${m.courseCode}.GRADE`,
        courseCode: m.courseCode,
        originalOcrValue: g.ocrG || g.status,
        normalizedOcrValue: g.ocrG || g.status,
        finalVerifiedValue: g.g || (g.status === 'ABSENT' ? 'AB' : g.status),
        wasCorrected: corrected,
        confidence: g.m === 'TESSERACT' ? '79%' : 'text',
        extractionMethod: g.m,
        reviewState: corrected ? 'CORRECTED' : 'CONFIRMED',
        writeState: 'READY',
        isSyntheticSample: true,
      });
    }

    if (s.subId === 'sample-sub-kavya-rev1') {
      b.set(doc(db, 'unmatched_courses', `${s.subId}__u1`), {
        submissionId: s.subId,
        registerNumberText: s.reg,
        studentUid: '',
        rawCourseCode: '25EXT99',
        normalizedCourseCode: '25EXT99',
        rawCourseName: 'Elective Seminar Workshop',
        rawGrade: 'A',
        rawGradePoint: '8',
        pageNumber: 1,
        extractionMethod: 'TESSERACT',
        confidence: '74%',
        disposition: 'ADMIN_REVIEW',
        writeState: 'READY',
        isSyntheticSample: true,
      });
    }

    try {
      await withTransientRetry(() => b.commit());
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `synthetic_sample/${s.subId}`);
    }
  }
}

/**
 * Safe test-data cleanup workflow (SUPER_ADMIN only).
 * Firestore rules hard-enforce `existing().isSyntheticSample == true`, so real student
 * records can NEVER be deleted by this helper.
 */
export async function cleanupSyntheticSampleCohort(): Promise<number> {
  const targetCols = [
    'ocr_audit',
    'subject_results',
    'unmatched_courses',
    'consent_records',
    'semester_summary',
    'submission_history',
  ];

  const BATCH_LIMIT = 500;
  let deletedCount = 0;

  try {
    for (const colName of targetCols) {
      while (true) {
        const q = query(collection(db, colName), where('isSyntheticSample', '==', true), limit(BATCH_LIMIT));
        const snap = await getDocs(q);
        if (snap.empty) break;

        const batch = writeBatch(db);
        for (const d of snap.docs) {
          batch.delete(d.ref);
          deletedCount++;
        }
        await withTransientRetry(() => batch.commit());
        if (snap.docs.length < BATCH_LIMIT) break;
      }
    }

    // Delete synthetic revision slots under synthetic roster rows, then the roster rows themselves
    while (true) {
      const synthRosterSnap = await getDocs(
        query(collection(db, 'roster'), where('isSyntheticSample', '==', true), limit(100))
      );
      if (synthRosterSnap.empty) break;

      for (const rDoc of synthRosterSnap.docs) {
        while (true) {
          const slotSnap = await getDocs(
            query(collection(db, 'roster', rDoc.id, 'revision_slots'), where('isSyntheticSample', '==', true), limit(BATCH_LIMIT))
          );
          if (slotSnap.empty) break;

          const slotBatch = writeBatch(db);
          for (const s of slotSnap.docs) {
            slotBatch.delete(s.ref);
            deletedCount++;
          }
          await withTransientRetry(() => slotBatch.commit());
          if (slotSnap.docs.length < BATCH_LIMIT) break;
        }
      }

      const rosterBatch = writeBatch(db);
      for (const rDoc of synthRosterSnap.docs) {
        rosterBatch.delete(rDoc.ref);
        deletedCount++;
      }
      await withTransientRetry(() => rosterBatch.commit());
      if (synthRosterSnap.docs.length < 100) break;
    }

    return deletedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'synthetic_sample_cleanup');
  }
}

export interface AdminDashboardBundle {
  configs: ConfigRecord[];
  roster: RosterRecord[];
  subjectMaster: SubjectMasterRecord[];
  admins: AdminAllowlistRecord[];
  history: SubmissionHistoryRecord[];
  results: SubjectResultRecord[];
  summaries: SemesterSummaryRecord[];
  audits: OcrAuditRecord[];
  unmatched: UnmatchedCourseRecord[];
  corrections: AdminCorrectionRecord[];
  derivedRows: DerivedFinalResultRow[];
}

export async function fetchAdminDashboardData(): Promise<AdminDashboardBundle> {
  try {
    const [
      configs,
      rosterDocs,
      subjectMaster,
      adminsSnap,
      historyDocs,
      resultsDocs,
      summariesDocs,
      auditsDocs,
      unmatchedDocs,
      correctionsDocs,
    ] = await Promise.all([
      fetchConfigs(),
      fetchAllDocsPaginated('roster', 250),
      fetchSubjectMaster(),
      getDocs(query(collection(db, 'admin_allowlist'), limit(100))),
      fetchAllDocsPaginated('submission_history', 250),
      fetchAllDocsPaginated('subject_results', 500),
      fetchAllDocsPaginated('semester_summary', 250),
      fetchAllDocsPaginated('ocr_audit', 500),
      fetchAllDocsPaginated('unmatched_courses', 250),
      fetchAllDocsPaginated('admin_corrections', 250),
    ]);

    const roster = rosterDocs
      .map((d) => mapRosterDoc(d.data()))
      .sort((a, b) => a.registerNumberText.localeCompare(b.registerNumberText));

    const admins: AdminAllowlistRecord[] = adminsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        googleSub: String(data.googleSub || d.id),
        emailLowercase: String(data.emailLowercase || ''),
        role: (data.role as AdminRole) || 'READ_ONLY_ADMIN',
        active: Boolean(data.active),
        permissionScope: String(data.permissionScope || ''),
        addedAtUtc: toDateOrNull(data.addedAtUtc),
        addedBySub: String(data.addedBySub || ''),
      };
    });

    const history = historyDocs.map((d) => mapHistoryDoc(d.data()));
    const results = resultsDocs.map((d) => d.data() as SubjectResultRecord);
    const summaries = summariesDocs.map((d) => d.data() as SemesterSummaryRecord);
    const audits = auditsDocs.map((d) => d.data() as OcrAuditRecord);
    const unmatched = unmatchedDocs.map((d) => ({
      ...(d.data() as UnmatchedCourseRecord),
      docId: d.id,
    }));
    const corrections: AdminCorrectionRecord[] = correctionsDocs.map((d) => {
      const data = d.data();
      return {
        correctionId: String(data.correctionId || d.id),
        oldSubmissionId: String(data.oldSubmissionId || ''),
        newSubmissionId: String(data.newSubmissionId || ''),
        registerNumberText: String(data.registerNumberText || ''),
        fieldKey: String(data.fieldKey || ''),
        previousValue: String(data.previousValue || ''),
        correctedValue: String(data.correctedValue || ''),
        reason: String(data.reason || ''),
        adminGoogleSub: String(data.adminGoogleSub || ''),
        adminEmail: String(data.adminEmail || ''),
        createdAtUtc: toDateOrNull(data.createdAtUtc),
        writeState: (data.writeState as AdminCorrectionRecord['writeState']) || 'READY',
      };
    });

    const derivedRows = buildDerivedRowsForSemester(
      { roster, history, results, summaries, audits, unmatched },
      'ALL'
    );

    return {
      configs,
      roster,
      subjectMaster,
      admins,
      history,
      results,
      summaries,
      audits,
      unmatched,
      corrections,
      derivedRows,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin_dashboard');
  }
}

/**
 * Pure helper computing latest committed rows either across all submitted semesters
 * per student (semesterFilter === 'ALL') or exactly 1 row per student for a chosen semester (I–X).
 */
export function buildDerivedRowsForSemester(
  source: Pick<AdminDashboardBundle, 'roster' | 'history' | 'results' | 'summaries' | 'audits' | 'unmatched'>,
  semesterFilter: SemesterCode | 'ALL'
): DerivedFinalResultRow[] {
  const summaryBySub = new Map(source.summaries.map((s) => [s.submissionId, s]));
  const resultsBySub = new Map<string, SubjectResultRecord[]>();
  const auditsBySub = new Map<string, OcrAuditRecord[]>();
  const unmatchedBySub = new Map<string, UnmatchedCourseRecord[]>();

  for (const r of source.results) {
    if (!resultsBySub.has(r.submissionId)) resultsBySub.set(r.submissionId, []);
    resultsBySub.get(r.submissionId)!.push(r);
  }
  for (const a of source.audits) {
    if (!auditsBySub.has(a.submissionId)) auditsBySub.set(a.submissionId, []);
    auditsBySub.get(a.submissionId)!.push(a);
  }
  for (const u of source.unmatched) {
    if (!unmatchedBySub.has(u.submissionId)) unmatchedBySub.set(u.submissionId, []);
    unmatchedBySub.get(u.submissionId)!.push(u);
  }

  const getHistSemester = (h: SubmissionHistoryRecord): SemesterCode =>
    summaryBySub.get(h.submissionId)?.semester || h.semester || DEFAULT_ACTIVE_SEMESTER;

  const makeRow = (
    student: RosterRecord,
    semester: SemesterCode | undefined,
    matchingHist: SubmissionHistoryRecord[]
  ): DerivedFinalResultRow => {
    const sorted = [...matchingHist].sort((a, b) => b.revisionNo - a.revisionNo);
    const latestCommitted = sorted.find((h) => h.submissionState === 'COMMITTED') || null;
    const hasPendingOnly = !latestCommitted && sorted.some((h) => h.submissionState === 'PENDING');

    const latestResults = latestCommitted ? resultsBySub.get(latestCommitted.submissionId) || [] : [];
    const latestAudits = latestCommitted ? auditsBySub.get(latestCommitted.submissionId) || [] : [];
    const latestUnmatched = latestCommitted ? unmatchedBySub.get(latestCommitted.submissionId) || [] : [];

    return {
      roster: student,
      semester: latestCommitted ? getHistSemester(latestCommitted) : semester,
      submissionStateLabel: latestCommitted
        ? 'SUBMITTED'
        : hasPendingOnly
          ? 'PENDING_REVIEW'
          : 'NOT_SUBMITTED',
      latest: latestCommitted,
      summary: latestCommitted ? summaryBySub.get(latestCommitted.submissionId) || null : null,
      subjects: latestResults,
      audits: latestAudits,
      unmatched: latestUnmatched,
      revisionCount: sorted.filter((h) => h.submissionState === 'COMMITTED').length,
      hasCorrectedFields:
        latestResults.some((r) => r.reviewState === 'CORRECTED') ||
        latestAudits.some((a) => a.wasCorrected),
      hasLowConfidenceFields: latestAudits.some((a) => a.reviewState === 'LOW_CONFIDENCE'),
      hasUnmatchedCourses: latestUnmatched.length > 0,
      hasUGrade: latestResults.some((r) => r.verifiedGrade.toUpperCase() === 'U'),
      hasNonGradeStatus: latestResults.some(
        (r) =>
          r.resultStatus === 'ABSENT' ||
          r.resultStatus === 'WITHDREW' ||
          r.resultStatus === 'OTHER_OFFICIAL_STATUS'
      ),
    };
  };

  const out: DerivedFinalResultRow[] = [];
  for (const student of source.roster) {
    const studentHist = source.history.filter(
      (h) => h.registerNumberText === student.registerNumberText
    );
    if (semesterFilter !== 'ALL') {
      const semHist = studentHist.filter((h) => getHistSemester(h) === semesterFilter);
      out.push(makeRow(student, semesterFilter, semHist));
      continue;
    }

    const bySem = new Map<SemesterCode, SubmissionHistoryRecord[]>();
    for (const h of studentHist) {
      const s = getHistSemester(h);
      if (!bySem.has(s)) bySem.set(s, []);
      bySem.get(s)!.push(h);
    }

    if (bySem.size === 0) {
      out.push(makeRow(student, undefined, []));
    } else {
      for (const [sem, histList] of bySem.entries()) {
        out.push(makeRow(student, sem, histList));
      }
    }
  }
  return out;
}

export async function updateConfigSetting(
  key: string,
  value: string,
  description: string,
  adminUid: string,
  isDeadline?: boolean
): Promise<void> {
  const trimmed = value.trim();
  const data: Record<string, unknown> = {
    key,
    value: trimmed,
    updatedAtUtc: serverTimestamp(),
    updatedBySub: adminUid,
    description,
  };
  if (isDeadline) {
    if (trimmed) {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) {
        throw new Error('Enter a valid ISO UTC deadline timestamp (e.g. 2027-01-15T18:29:59.000Z).');
      }
      data.timestampValue = Timestamp.fromDate(parsed);
    }
  }
  try {
    await setDoc(doc(db, 'config', key), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `config/${key}`);
  }
}

export async function upsertRosterEntry(
  entry: {
    registerNumberText: string;
    officialName: string;
    collegeEmailLowercase: string;
    active: boolean;
    registerFormatException: boolean;
    exceptionReason: string;
  },
  adminUid: string
): Promise<void> {
  const regNo = normalizeRegisterString(entry.registerNumberText);
  const emailLower = entry.collegeEmailLowercase.trim().toLowerCase();

  if (!regNo || !/^[a-zA-Z0-9_-]{4,32}$/.test(regNo)) {
    throw new Error('Register number must be 4–32 alphanumeric characters (stored as text).');
  }
  if (!isApprovedCitEmail(emailLower)) {
    throw new Error(`College email must end in @${REQUIRED_STUDENT_EMAIL_DOMAIN}.`);
  }
  if (!emailMatchesRegisterExact(emailLower, regNo)) {
    throw new Error(`Email local-part must match register number exactly (${regNo}@${REQUIRED_STUDENT_EMAIL_DOMAIN}).`);
  }

  const ref = doc(db, 'roster', regNo);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      // Preserve existing googleSub, identityStatus, and linkedAtUtc!
      await updateDoc(ref, {
        officialName: entry.officialName.trim(),
        collegeEmailLowercase: emailLower,
        active: entry.active,
        registerFormatException: entry.registerFormatException,
        exceptionReason: entry.exceptionReason.trim(),
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
    } else {
      await setDoc(ref, {
        registerNumberText: regNo,
        officialName: entry.officialName.trim(),
        collegeEmailLowercase: emailLower,
        googleSub: '',
        active: entry.active,
        identityStatus: 'UNLINKED',
        registerFormatException: entry.registerFormatException,
        exceptionReason: entry.exceptionReason.trim(),
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `roster/${regNo}`);
  }
}

export async function deleteRosterEntry(registerNumberText: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'roster', registerNumberText));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `roster/${registerNumberText}`);
  }
}

export async function deleteRosterUidLock(googleSub: string): Promise<void> {
  const cleanUid = googleSub.trim();
  if (!cleanUid) return;
  try {
    await deleteDoc(doc(db, 'roster_uid_locks', cleanUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `roster_uid_locks/${cleanUid}`);
  }
}

export interface BulkImportSummary {
  created: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

/**
 * RFC-4180 CSV bulk import (supports quoted fields & commas inside names).
 * NEVER overwrites existing googleSub, identityStatus, or linkedAtUtc links on re-import!
 */
export async function bulkImportRosterCsv(csvText: string, adminUid: string): Promise<BulkImportSummary> {
  const parsedRows = parseCsvText(csvText);
  if (parsedRows.length === 0) {
    return { created: 0, updated: 0, skipped: 0, warnings: [] };
  }

  // Load existing roster so re-imports preserve googleSub links atomically
  let existingDocs: QueryDocumentSnapshot[];
  try {
    existingDocs = await fetchAllDocsPaginated('roster', 250);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'roster');
  }
  const existingMap = new Map(existingDocs.map((d) => [d.id, mapRosterDoc(d.data())]));

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const warnings: string[] = [];
  const batch = writeBatch(db);

  for (let idx = 0; idx < parsedRows.length; idx++) {
    const cols = parsedRows[idx];
    // Skip header row
    if (idx === 0 && /register_?number/i.test(cols[0] || '')) continue;
    if (cols.length < 3) {
      skipped++;
      warnings.push(`Row ${idx + 1}: expected at least 3 columns (register_number, official_name, email).`);
      continue;
    }

    const [rawReg, rawName, rawEmail, exceptionFlag = '', reason = ''] = cols;
    const regNo = normalizeRegisterString(rawReg);
    const officialName = rawName.trim().slice(0, 120);
    const emailLower = rawEmail.trim().toLowerCase().slice(0, 180);

    if (!regNo || !/^[a-zA-Z0-9_-]{4,32}$/.test(regNo) || !officialName || !emailLower) {
      skipped++;
      warnings.push(`Row ${idx + 1}: invalid register number, name, or email.`);
      continue;
    }
    if (!emailMatchesRegisterExact(emailLower, regNo)) {
      skipped++;
      warnings.push(`Row ${idx + 1} (${regNo}): email must be exactly ${regNo}@${REQUIRED_STUDENT_EMAIL_DOMAIN}.`);
      continue;
    }

    const prev = existingMap.get(regNo);
    const ref = doc(db, 'roster', regNo);

    if (prev) {
      // Preserve existing Google link, identityStatus, and active flag; clear synthetic flag on real import
      batch.update(ref, {
        officialName,
        collegeEmailLowercase: emailLower,
        registerFormatException: exceptionFlag.toUpperCase() === 'TRUE',
        exceptionReason: reason.slice(0, 300),
        isSyntheticSample: false,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      updated++;
    } else {
      batch.set(ref, {
        registerNumberText: regNo,
        officialName,
        collegeEmailLowercase: emailLower,
        googleSub: '',
        active: true,
        identityStatus: 'UNLINKED',
        registerFormatException: exceptionFlag.toUpperCase() === 'TRUE',
        exceptionReason: reason.slice(0, 300),
        isSyntheticSample: false,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      created++;
    }

    if (created + updated >= 200) {
      if (idx + 1 < parsedRows.length) {
        warnings.push(`Reached the 200-row batch import cap. Remaining ${parsedRows.length - idx - 1} row(s) were not imported — split your CSV and import again.`);
      }
      break;
    }
  }

  if (created + updated > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'roster_bulk');
    }
  }

  return { created, updated, skipped, warnings };
}

export interface OfficialBatchImportSummary {
  total: number;
  created: number;
  updated: number;
  linksPreserved: number;
  syntheticCleared: number;
  excludedRollPresent: boolean;
}

/**
 * Atomically imports the verified 59-student M.Sc Data Science Batch 2025 roster
 * (roll number 14 / 2503717673821014 excluded). Preserves existing googleSub links,
 * identityStatus, linkedAtUtc, and active flags on existing records, and clears
 * isSyntheticSample on matched official register numbers (e.g., 1018, 1042) without
 * altering synthetic submission histories or production launch gates.
 */
export async function importOfficialBatch2025Roster(adminUid: string): Promise<OfficialBatchImportSummary> {
  let existingDocs: QueryDocumentSnapshot[];
  try {
    existingDocs = await fetchAllDocsPaginated('roster', 250);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'roster');
  }
  const existingMap = new Map(existingDocs.map((d) => [d.id, mapRosterDoc(d.data())]));

  const batch = writeBatch(db);
  let created = 0;
  let updated = 0;
  let linksPreserved = 0;
  let syntheticCleared = 0;

  for (const entry of OFFICIAL_BATCH_2025_ROSTER) {
    const regNo = normalizeRegisterString(entry.registerNumberText);
    const prev = existingMap.get(regNo);
    const ref = doc(db, 'roster', regNo);

    if (prev) {
      if (prev.googleSub) linksPreserved++;
      if (prev.isSyntheticSample) syntheticCleared++;
      batch.update(ref, {
        officialName: entry.officialName,
        collegeEmailLowercase: entry.collegeEmailLowercase,
        registerFormatException: entry.registerFormatException,
        exceptionReason: entry.exceptionReason,
        isSyntheticSample: false,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      updated++;
    } else {
      batch.set(ref, {
        registerNumberText: regNo,
        officialName: entry.officialName,
        collegeEmailLowercase: entry.collegeEmailLowercase,
        googleSub: '',
        active: true,
        identityStatus: 'UNLINKED',
        registerFormatException: entry.registerFormatException,
        exceptionReason: entry.exceptionReason,
        isSyntheticSample: false,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      created++;
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'roster_official_batch_2025');
  }

  return {
    total: OFFICIAL_BATCH_2025_ROSTER.length,
    created,
    updated,
    linksPreserved,
    syntheticCleared,
    excludedRollPresent: existingMap.has(EXCLUDED_ROLL_NUMBER),
  };
}

export interface OpenEverythingSummary {
  configsUpdated: number;
  subjectsAdded: number;
  subjectsEnabled: number;
  activeSemester: SemesterCode;
  roster: OfficialBatchImportSummary;
}

/**
 * One-click Super-Admin readiness action: opens all live collection switches,
 * clears any blocking deadline so submissions stay open indefinitely, preserves
 * valid ACTIVE_SEMESTER and custom settings/credits, ensures all starter and
 * existing subjects are enabled, and pre-loads the 59-student Batch 2025 roster
 * while preserving existing Google account links.
 */
export async function openEverythingForCollection(adminUid: string): Promise<OpenEverythingSummary> {
  let configSnap;
  let subjectSnap;
  try {
    [configSnap, subjectSnap] = await Promise.all([
      getDocs(query(collection(db, 'config'), limit(50))),
      getDocs(query(collection(db, 'subject_master'), limit(200))),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'open_everything_preflight');
  }

  const existingConfig = new Map<string, DocumentData>();
  configSnap.docs.forEach((d) => existingConfig.set(d.id, d.data()));

  const existingSubjects = new Map<string, DocumentData>();
  subjectSnap.docs.forEach((d) => existingSubjects.set(d.id, d.data()));

  const rawExistingSem = String(existingConfig.get('ACTIVE_SEMESTER')?.value || '').trim().toUpperCase();
  const activeSemester: SemesterCode = (SEMESTER_OPTIONS as string[]).includes(rawExistingSem)
    ? (rawExistingSem as SemesterCode)
    : DEFAULT_ACTIVE_SEMESTER;

  const forceOpenValues: Record<string, string> = {
    COLLECTION_OPEN: 'TRUE',
    OPEN_SELF_REGISTRATION: 'FALSE',
    EDIT_DEADLINE_UTC: '',
    ACTIVE_CONSENT_VERSION: DEFAULT_CONSENT_VERSION,
    PROVISIONAL_RESULT_FLAG: 'TRUE',
    RETENTION_POLICY_APPROVED: 'TRUE',
    ACTIVE_SEMESTER: activeSemester,
  };

  const batch = writeBatch(db);
  let configsUpdated = 0;

  for (const seed of DEFAULT_CONFIG_SEED) {
    const existing = existingConfig.get(seed.key);
    const hasForcedValue = Object.prototype.hasOwnProperty.call(forceOpenValues, seed.key);
    const nextValue = hasForcedValue ? forceOpenValues[seed.key] : seed.value;

    const needsWrite =
      !existing ||
      (hasForcedValue &&
        (String(existing.value ?? '') !== nextValue ||
          (seed.key === 'EDIT_DEADLINE_UTC' && 'timestampValue' in existing)));

    if (!needsWrite) continue;

    batch.set(doc(db, 'config', seed.key), {
      key: seed.key,
      value: nextValue,
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
      description: seed.description,
    });
    configsUpdated++;
  }

  let subjectsAdded = 0;
  let subjectsEnabled = 0;

  for (const s of DEFAULT_SUBJECT_MASTER) {
    const existing = existingSubjects.get(s.courseCode);
    if (!existing) {
      batch.set(doc(db, 'subject_master', s.courseCode), {
        ...s,
        activeForCollection: true,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      subjectsAdded++;
    } else if (existing.activeForCollection !== true) {
      batch.update(doc(db, 'subject_master', s.courseCode), {
        activeForCollection: true,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      subjectsEnabled++;
    }
  }

  const defaultCodes = new Set(DEFAULT_SUBJECT_MASTER.map((s) => s.courseCode));
  for (const [code, data] of existingSubjects.entries()) {
    if (!defaultCodes.has(code) && data.activeForCollection !== true) {
      batch.update(doc(db, 'subject_master', code), {
        activeForCollection: true,
        updatedAtUtc: serverTimestamp(),
        updatedBySub: adminUid,
      });
      subjectsEnabled++;
    }
  }

  if (configsUpdated > 0 || subjectsAdded > 0 || subjectsEnabled > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'open_everything_config_subjects');
    }
  }

  const roster = await importOfficialBatch2025Roster(adminUid);

  return {
    configsUpdated,
    subjectsAdded,
    subjectsEnabled,
    activeSemester,
    roster,
  };
}

export async function updateSubjectCredits(
  course: SubjectMasterRecord,
  credits: string,
  adminUid: string
): Promise<void> {
  try {
    await setDoc(doc(db, 'subject_master', course.courseCode), {
      courseCode: course.courseCode,
      officialCourseName: course.officialCourseName,
      courseType: course.courseType,
      activeForCollection: course.activeForCollection,
      officialCredits: credits.trim().slice(0, 12),
      allowedResultStatuses: course.allowedResultStatuses,
      allowedGrades: course.allowedGrades,
      gradePointRequired: course.gradePointRequired,
      masterVersion: course.masterVersion,
      semester: course.semester || 'ALL',
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `subject_master/${course.courseCode}`);
  }
}

export async function upsertSubjectMasterEntry(
  entry: {
    courseCode: string;
    officialCourseName: string;
    courseType: SubjectMasterRecord['courseType'];
    semester: SemesterCode | 'ALL';
    officialCredits: string;
    activeForCollection: boolean;
  },
  adminUid: string
): Promise<void> {
  const code = entry.courseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{2,24}$/.test(code)) {
    throw new Error('Course code must be 2–24 letters or digits.');
  }
  const name = entry.officialCourseName.trim().slice(0, 160);
  if (name.length < 2) {
    throw new Error('Enter an official course name (at least 2 characters).');
  }
  const isHumanValues = entry.courseType === 'HUMAN_VALUES';
  const isOptional = entry.courseType === 'OPTIONAL';
  const allowedResultStatuses: SubjectMasterRecord['allowedResultStatuses'] = isHumanValues
    ? ['PRESENT', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS']
    : isOptional
      ? ['ATTENDED', 'NOT_ATTENDED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS']
      : ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'];

  try {
    await setDoc(doc(db, 'subject_master', code), {
      courseCode: code,
      officialCourseName: name,
      courseType: entry.courseType,
      activeForCollection: entry.activeForCollection,
      officialCredits: entry.officialCredits.trim().slice(0, 12),
      allowedResultStatuses,
      allowedGrades: isHumanValues ? [] : APPROVED_GRADES,
      gradePointRequired: !isHumanValues,
      masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
      semester: entry.semester,
      updatedAtUtc: serverTimestamp(),
      updatedBySub: adminUid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `subject_master/${code}`);
  }
}

export async function deleteSubjectMasterEntry(courseCode: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'subject_master', courseCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `subject_master/${courseCode}`);
  }
}

export async function upsertAdminAllowlistEntry(
  params: {
    googleSub: string;
    emailLowercase: string;
    role: AdminRole;
    active: boolean;
    permissionScope: string;
  },
  addedBySub: string
): Promise<void> {
  const id = params.googleSub.trim();
  if (!id || !/^[a-zA-Z0-9_-]{4,128}$/.test(id)) {
    throw new Error('Provide the admin’s Firebase/Google UID (alphanumeric, dashes, underscores).');
  }
  try {
    const adminRef = doc(db, 'admin_allowlist', id);
    const existingSnap = await getDoc(adminRef);
    const existingData = existingSnap.exists() ? existingSnap.data() : null;
    await setDoc(adminRef, {
      googleSub: id,
      emailLowercase: params.emailLowercase.trim().toLowerCase(),
      role: params.role,
      active: params.active,
      permissionScope: params.permissionScope.trim() || params.role,
      addedAtUtc: existingData?.addedAtUtc || serverTimestamp(),
      addedBySub: existingData?.addedBySub || addedBySub,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admin_allowlist/${id}`);
  }
}

export async function updateUnmatchedDisposition(
  _submissionId: string,
  unmatchedIndexDocId: string,
  disposition: UnmatchedDisposition
): Promise<void> {
  const cleanDocId = unmatchedIndexDocId.trim();
  if (!cleanDocId) {
    throw new Error('Missing unmatched course document ID. Refresh the admin console and try again.');
  }
  try {
    await updateDoc(doc(db, 'unmatched_courses', cleanDocId), {
      disposition,
      writeState: 'READY',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `unmatched_courses/${cleanDocId}`);
  }
}

export async function createAdminCorrectionRevision(params: {
  row: DerivedFinalResultRow;
  fieldKey: string;
  correctedValue: string;
  reason: string;
  adminUser: User;
}): Promise<SubmissionCommitReceipt> {
  const { row, fieldKey, correctedValue, reason, adminUser } = params;
  const trimmedReason = reason.trim();
  const normalizedAdminEmail = (adminUser.email || '').trim().toLowerCase();
  if (!row.latest || !row.summary) {
    throw new Error('Student has no committed submission to correct.');
  }
  if (trimmedReason.length < 4) {
    throw new Error('Enter a clear reason for this admin correction (at least 4 characters).');
  }

  const newSubId = generateUuid();
  const correctionId = generateUuid();
  const oldSub = row.latest;
  const nextRev = oldSub.revisionNo + 1;

  let newGpa = row.summary.semesterIiiGpa;
  let newCgpa = row.summary.cgpaUpToSemesterIii;
  let previousValue = '';

  const updatedSubjects = row.subjects.map((s) => ({ ...s }));

  if (fieldKey === 'SEMESTER_III_GPA') {
    previousValue = newGpa;
    newGpa = correctedValue.trim();
  } else if (fieldKey === 'CGPA_UP_TO_SEMESTER_III') {
    previousValue = newCgpa;
    newCgpa = correctedValue.trim();
  } else if (fieldKey.includes('.')) {
    const [courseCode, attr] = fieldKey.split('.');
    const target = updatedSubjects.find((s) => s.courseCode === courseCode);
    if (!target) throw new Error(`Course ${courseCode} not found in latest snapshot.`);
    if (attr === 'GRADE') {
      previousValue = target.verifiedGrade;
      target.verifiedGrade = correctedValue.trim();
      target.reviewState = 'CORRECTED';
    } else if (attr === 'GRADE_POINT') {
      previousValue = target.verifiedGradePoint;
      target.verifiedGradePoint = correctedValue.trim();
      target.reviewState = 'CORRECTED';
    } else if (attr === 'STATUS') {
      previousValue = target.resultStatus;
      target.resultStatus = correctedValue.trim() as SubjectResultRecord['resultStatus'];
      target.reviewState = 'CORRECTED';
    }
  }

  const payloadSha256 = await computeCanonicalPayloadSha256({
    correctionId,
    oldSubId: oldSub.submissionId,
    fieldKey,
    previousValue,
    correctedValue: correctedValue.trim(),
    newGpa,
    newCgpa,
    subjects: updatedSubjects,
  });

  try {
    const sem: SemesterCode =
      row.summary?.semester || row.semester || oldSub.semester || DEFAULT_ACTIVE_SEMESTER;
    const slotRef = doc(
      db,
      'roster',
      row.roster.registerNumberText,
      'revision_slots',
      `${row.roster.registerNumberText}__s${sem}__r${nextRev}`
    );
    const historyRef = doc(db, 'submission_history', newSubId);
    const isSynth = Boolean(oldSub.isSyntheticSample);

    // Pre-flight concurrency check before staging child documents
    const preSlotSnap = await getDoc(slotRef);
    if (preSlotSnap.exists()) {
      throw new AdminRevisionError('Another revision was committed concurrently. Refresh and try again.');
    }

    // 2-phase staging keeps Firestore rules safely under the 20-lookup limit for non-bootstrap admins.
    // Note: admin_corrections has `allow update: if false`, so it is written directly in the final transaction.
    await setDoc(historyRef, {
      submissionId: newSubId,
      registerNumberText: row.roster.registerNumberText,
      studentUid: oldSub.studentUid,
      verifiedEmail: oldSub.verifiedEmail,
      revisionNo: nextRev,
      submissionType: 'ADMIN_CORRECTION',
      supersedesSubmissionId: oldSub.submissionId,
      submissionState: 'PENDING',
      payloadSha256,
      createdAtUtc: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
      provisionalResultFlag: oldSub.provisionalResultFlag,
      semester: sem,
      ...(isSynth ? { isSyntheticSample: true } : {}),
    });

    const stagedWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [
      {
        ref: doc(db, 'semester_summary', newSubId),
        data: {
          submissionId: newSubId,
          registerNumberText: row.roster.registerNumberText,
          studentUid: oldSub.studentUid,
          semester: sem,
          semesterIiiGpa: newGpa,
          cgpaUpToSemesterIii: newCgpa,
          finalConfirmation: true,
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      },
      {
        ref: doc(db, 'consent_records', newSubId),
        data: {
          submissionId: newSubId,
          registerNumberText: row.roster.registerNumberText,
          studentUid: oldSub.studentUid,
          noticeVersion: 'ADMIN_CORRECTION',
          accepted: true,
          acceptedAtUtc: serverTimestamp(),
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      },
      ...updatedSubjects.map((s) => ({
        ref: doc(db, 'subject_results', `${newSubId}__${s.courseCode}`),
        data: {
          ...s,
          submissionId: newSubId,
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      })),
    ];

    await commitStagedWritesSequentially(stagedWrites, 2);

    await runTransaction(db, async (tx) => {
      const slotSnap = await tx.get(slotRef);
      if (slotSnap.exists()) {
        throw new AdminRevisionError('Another revision was committed concurrently. Refresh and try again.');
      }

      tx.set(slotRef, {
        submissionId: newSubId,
        registerNumberText: row.roster.registerNumberText,
        studentUid: oldSub.studentUid,
        revisionNo: nextRev,
        semester: sem,
        committedAtUtc: serverTimestamp(),
        ...(isSynth ? { isSyntheticSample: true } : {}),
      });

      tx.update(historyRef, {
        submissionState: 'COMMITTED',
        committedAtUtc: serverTimestamp(),
      });

      for (const item of stagedWrites) {
        tx.update(item.ref, { writeState: 'READY' });
      }

      tx.set(doc(db, 'admin_corrections', correctionId), {
        correctionId,
        oldSubmissionId: oldSub.submissionId,
        newSubmissionId: newSubId,
        registerNumberText: row.roster.registerNumberText,
        fieldKey,
        previousValue: String(previousValue).slice(0, 300),
        correctedValue: correctedValue.trim().slice(0, 300),
        reason: trimmedReason.slice(0, 500),
        adminGoogleSub: adminUser.uid,
        adminEmail: normalizedAdminEmail,
        createdAtUtc: serverTimestamp(),
        writeState: 'READY',
      });
    });

    return {
      status: 'COMMITTED',
      submissionId: newSubId,
      revisionNo: nextRev,
      committedAtUtc: new Date(),
      replayed: false,
    };
  } catch (err) {
    if (err instanceof AdminRevisionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, 'admin_corrections');
  }
}

export interface AdminEditableSubjectInput {
  courseCode: string;
  courseNameSnapshot: string;
  resultStatus: SubjectResultRecord['resultStatus'];
  officialStatusCode: string;
  verifiedGrade: string;
  verifiedGradePoint: string;
  ocrGrade?: string;
  ocrGradePoint?: string;
  extractionMethod?: SubjectResultRecord['extractionMethod'];
  reviewState?: SubjectResultRecord['reviewState'];
}

/**
 * Full per-student, per-subject Edit / Add / Delete (including duplicate cleanup).
 * Never mutates historical snapshots in place — commits a brand-new immutable
 * ADMIN_CORRECTION revision containing only the kept/edited/added subjects, with
 * a complete audit summary logged in admin_corrections.
 */
export async function createAdminMultiSubjectRevision(params: {
  row: DerivedFinalResultRow;
  nextGpa: string;
  nextCgpa: string;
  nextSubjects: AdminEditableSubjectInput[];
  changeSummary: string;
  previousSummary: string;
  reason: string;
  adminUser: User;
}): Promise<SubmissionCommitReceipt> {
  const { row, nextGpa, nextCgpa, nextSubjects, changeSummary, previousSummary, reason, adminUser } = params;
  const trimmedReason = reason.trim();
  const normalizedAdminEmail = (adminUser.email || '').trim().toLowerCase();

  if (!row.latest || !row.summary) {
    throw new Error('Student has no committed submission to edit.');
  }
  if (trimmedReason.length < 4) {
    throw new Error('Enter a clear reason for this correction (at least 4 characters).');
  }
  if (!nextGpa.trim() || !nextCgpa.trim()) {
    throw new Error('Semester GPA and Cumulative CGPA are required.');
  }

  // Deduplicate normalized codes strictly so Firestore doc IDs never collide inside the revision
  const seenCodes = new Set<string>();
  const sanitizedSubjects: SubjectResultRecord[] = [];
  for (const s of nextSubjects) {
    const code = s.courseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{2,24}$/.test(code)) {
      throw new Error(`Invalid course code "${s.courseCode}". Use 2–24 letters or digits.`);
    }
    if (seenCodes.has(code)) {
      throw new Error(`Duplicate course code "${code}" still exists in the draft. Remove or rename the duplicate before saving.`);
    }
    seenCodes.add(code);
    const grade = s.verifiedGrade.trim().toUpperCase().slice(0, 8);
    if (grade && !APPROVED_GRADES.includes(grade as (typeof APPROVED_GRADES)[number])) {
      throw new Error(`Invalid grade "${grade}" on ${code}. Allowed: ${APPROVED_GRADES.join(', ')}.`);
    }
    sanitizedSubjects.push({
      submissionId: '',
      registerNumberText: row.roster.registerNumberText,
      studentUid: row.latest.studentUid,
      courseCode: code,
      courseNameSnapshot: (s.courseNameSnapshot.trim() || code).slice(0, 160),
      resultStatus: s.resultStatus,
      officialStatusCode: s.officialStatusCode.trim().toUpperCase().slice(0, 24),
      verifiedGrade: grade,
      verifiedGradePoint: s.verifiedGradePoint.trim().slice(0, 16),
      ocrGrade: (s.ocrGrade || '').slice(0, 24),
      ocrGradePoint: (s.ocrGradePoint || '').slice(0, 24),
      extractionMethod: s.extractionMethod || 'MANUAL',
      reviewState: s.reviewState || 'CORRECTED',
      writeState: 'STAGED',
    });
  }

  const newSubId = generateUuid();
  const correctionId = generateUuid();
  const oldSub = row.latest;
  const nextRev = oldSub.revisionNo + 1;

  const payloadSha256 = await computeCanonicalPayloadSha256({
    correctionId,
    oldSubId: oldSub.submissionId,
    fieldKey: 'SUBJECT_SET_EDIT',
    previousSummary,
    changeSummary,
    nextGpa: nextGpa.trim(),
    nextCgpa: nextCgpa.trim(),
    subjects: sanitizedSubjects,
  });

  try {
    const sem: SemesterCode =
      row.summary?.semester || row.semester || oldSub.semester || DEFAULT_ACTIVE_SEMESTER;
    const slotRef = doc(
      db,
      'roster',
      row.roster.registerNumberText,
      'revision_slots',
      `${row.roster.registerNumberText}__s${sem}__r${nextRev}`
    );
    const historyRef = doc(db, 'submission_history', newSubId);
    const isSynth = Boolean(oldSub.isSyntheticSample);

    const preSlotSnap = await getDoc(slotRef);
    if (preSlotSnap.exists()) {
      throw new AdminRevisionError('Another revision was committed concurrently. Refresh and try again.');
    }

    await setDoc(historyRef, {
      submissionId: newSubId,
      registerNumberText: row.roster.registerNumberText,
      studentUid: oldSub.studentUid,
      verifiedEmail: oldSub.verifiedEmail,
      revisionNo: nextRev,
      submissionType: 'ADMIN_CORRECTION',
      supersedesSubmissionId: oldSub.submissionId,
      submissionState: 'PENDING',
      payloadSha256,
      createdAtUtc: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
      provisionalResultFlag: oldSub.provisionalResultFlag,
      semester: sem,
      ...(isSynth ? { isSyntheticSample: true } : {}),
    });

    const stagedWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [
      {
        ref: doc(db, 'semester_summary', newSubId),
        data: {
          submissionId: newSubId,
          registerNumberText: row.roster.registerNumberText,
          studentUid: oldSub.studentUid,
          semester: sem,
          semesterIiiGpa: nextGpa.trim().slice(0, 16),
          cgpaUpToSemesterIii: nextCgpa.trim().slice(0, 16),
          finalConfirmation: true,
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      },
      {
        ref: doc(db, 'consent_records', newSubId),
        data: {
          submissionId: newSubId,
          registerNumberText: row.roster.registerNumberText,
          studentUid: oldSub.studentUid,
          noticeVersion: 'ADMIN_CORRECTION',
          accepted: true,
          acceptedAtUtc: serverTimestamp(),
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      },
      ...sanitizedSubjects.map((s) => ({
        ref: doc(db, 'subject_results', `${newSubId}__${s.courseCode}`),
        data: {
          ...s,
          submissionId: newSubId,
          writeState: 'STAGED',
          ...(isSynth ? { isSyntheticSample: true } : {}),
        },
      })),
    ];

    await commitStagedWritesSequentially(stagedWrites, 2);

    await runTransaction(db, async (tx) => {
      const slotSnap = await tx.get(slotRef);
      if (slotSnap.exists()) {
        throw new AdminRevisionError('Another revision was committed concurrently. Refresh and try again.');
      }

      tx.set(slotRef, {
        submissionId: newSubId,
        registerNumberText: row.roster.registerNumberText,
        studentUid: oldSub.studentUid,
        revisionNo: nextRev,
        semester: sem,
        committedAtUtc: serverTimestamp(),
        ...(isSynth ? { isSyntheticSample: true } : {}),
      });

      tx.update(historyRef, {
        submissionState: 'COMMITTED',
        committedAtUtc: serverTimestamp(),
      });

      for (const item of stagedWrites) {
        tx.update(item.ref, { writeState: 'READY' });
      }

      tx.set(doc(db, 'admin_corrections', correctionId), {
        correctionId,
        oldSubmissionId: oldSub.submissionId,
        newSubmissionId: newSubId,
        registerNumberText: row.roster.registerNumberText,
        fieldKey: 'SUBJECT_SET_EDIT',
        previousValue: (previousSummary || 'Prior subject set').slice(0, 300),
        correctedValue: (changeSummary || 'Updated subject set').slice(0, 300),
        reason: trimmedReason.slice(0, 500),
        adminGoogleSub: adminUser.uid,
        adminEmail: normalizedAdminEmail,
        createdAtUtc: serverTimestamp(),
        writeState: 'READY',
      });
    });

    return {
      status: 'COMMITTED',
      submissionId: newSubId,
      revisionNo: nextRev,
      committedAtUtc: new Date(),
      replayed: false,
    };
  } catch (err) {
    if (err instanceof AdminRevisionError) throw err;
    handleFirestoreError(err, OperationType.WRITE, 'admin_corrections');
  }
}
