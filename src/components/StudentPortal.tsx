import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileText,
  FlaskConical,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  DRAFT_NOTICE_SECTIONS,
  GRADE_DISPLAY_LABELS,
  KNOWN_COMMON_PREFIX,
  OFFICIAL_LEGEND_NOTES,
  RESULT_STATUS_LABELS,
} from '../data/specConstants';
import {
  createEmptySubjectRows,
  extractMarksheetLocally,
  ExtractionProgress,
  runSampleMarksheetCase,
  SAMPLE_MARKSHEET_CASES,
} from '../lib/marksheetParser';
import {
  SubmissionCommitReceipt,
  SubmissionError,
  submitStudentResultAtomically,
} from '../lib/firestoreService';
import {
  evaluateGpaFeedback,
  evaluateLaunchGates,
  formatUtcInTimezone,
  generateUuid,
  identityStringsMatch,
  parseAcademicSummaryValue,
  validateFullSubmission,
} from '../lib/validation';
import { getReleasedRankForStudent } from '../lib/rankService';
import {
  ConfigRecord,
  EditableSubjectRow,
  ExtractedDocumentResult,
  LatestStudentSnapshot,
  ResultStatus,
  RosterRecord,
  SemesterCode,
  SubjectMasterRecord,
} from '../types/domain';
import studentBannerImg from '../assets/images/holiday_student_banner_1798112970321.jpg';
import { GpaFeedbackCard } from './GpaFeedbackCard';
import { MarksheetPreviewPane } from './MarksheetPreviewPane';
import {
  AnimatedCheckmark,
  HolidayConfettiBurst,
  LUXURY_EASE,
  LUXURY_SPRING,
  SpringButton,
  SpringCheckbox,
} from './MotionPrimitives';

interface Props {
  roster: RosterRecord;
  configs: ConfigRecord[];
  subjectMaster: SubjectMasterRecord[];
  latestSnapshot: LatestStudentSnapshot | null;
  latestBySemester: Partial<Record<SemesterCode, LatestStudentSnapshot>>;
  onRefreshSnapshot: () => Promise<void>;
  onEnsureFreshAuth: () => Promise<void>;
  onTriggerCelebrate?: () => void;
}

export function StudentPortal({
  roster,
  configs,
  subjectMaster,
  latestBySemester,
  onRefreshSnapshot,
  onEnsureFreshAuth,
  onTriggerCelebrate,
}: Props) {
  const gates = useMemo(() => evaluateLaunchGates(configs), [configs]);
  const editingClosed = !gates.productionOpenForStudent;
  const displayTimezone = gates.displayTimezone;
  const maxFileSizeMb = gates.maxFileSizeMb;
  const activeConsentVersion = gates.activeConsentVersion;
  const provisionalFlag = gates.provisionalResultFlag;
  const commonPrefixVerified = gates.commonPrefixVerified;
  const deadlineDate = gates.deadlineDate;

  const announcementText = useMemo(
    () => (configs.find((c) => c.key === 'CLASS_ANNOUNCEMENT')?.value || '').trim(),
    [configs]
  );
  const announcementLevel = useMemo(() => {
    const raw = (configs.find((c) => c.key === 'CLASS_ANNOUNCEMENT_LEVEL')?.value || 'OFF').trim().toUpperCase();
    return raw === 'INFO' || raw === 'WARN' || raw === 'URGENT' ? raw : 'OFF';
  }, [configs]);
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem('result_vault_dismissed_announcement') || '';
    } catch {
      return '';
    }
  });
  const showAnnouncement =
    announcementLevel !== 'OFF' &&
    announcementText.length > 0 &&
    dismissedAnnouncement !== announcementText;

  const getSubjectsForSemester = (sem: SemesterCode) => {
    const filtered = subjectMaster.filter(
      (s) => !s.semester || s.semester === 'ALL' || s.semester === sem
    );
    return filtered.length > 0 ? filtered : subjectMaster;
  };

  // Build initial editable rows from the target semester's latest committed revision if present
  const buildRowsFromSnapshot = (
    snap: LatestStudentSnapshot | null,
    sem: SemesterCode
  ): EditableSubjectRow[] => {
    const scopedMaster = getSubjectsForSemester(sem);
    const base = createEmptySubjectRows(scopedMaster);
    if (!snap) return base;
    const byCode = new Map(snap.subjects.map((s) => [s.courseCode, s]));
    return base.map((row) => {
      const prev = byCode.get(row.courseCode);
      if (!prev) return row;
      return {
        ...row,
        resultStatus: prev.resultStatus,
        officialStatusCode: prev.officialStatusCode,
        verifiedGrade: prev.verifiedGrade,
        verifiedGradePoint: prev.verifiedGradePoint,
        ocrGrade: prev.ocrGrade,
        ocrGradePoint: prev.ocrGradePoint,
        extractionMethod: 'CARRIED_FORWARD',
        detectedInDoc: prev.resultStatus !== 'NOT_ATTENDED',
        explicitlyConfirmed: prev.resultStatus === 'NOT_ATTENDED',
      };
    });
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cleanupRef = useRef<(() => Promise<void>) | null>(null);
  const receiptHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [enhancedPreviewUrl, setEnhancedPreviewUrl] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState<boolean>(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState<boolean>(false);
  const [extractionProgress, setExtractionProgress] = useState<ExtractionProgress | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [extractedMeta, setExtractedMeta] = useState<ExtractedDocumentResult | null>(null);
  const [showSampleTester, setShowSampleTester] = useState<boolean>(false);
  const [showRawPreview, setShowRawPreview] = useState<boolean>(false);
  const [showNoticeDetails, setShowNoticeDetails] = useState<boolean>(false);

  const selectedSemester: SemesterCode = gates.activeSemester;
  const activeSemesterSnapshot = latestBySemester[selectedSemester] || null;
  const semesterSubjectMaster = useMemo(
    () => getSubjectsForSemester(selectedSemester),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subjectMaster, selectedSemester]
  );

  const [customCourseCode, setCustomCourseCode] = useState<string>('');
  const [customCourseName, setCustomCourseName] = useState<string>('');
  const [subjects, setSubjects] = useState<EditableSubjectRow[]>(() =>
    buildRowsFromSnapshot(latestBySemester[gates.activeSemester] || null, gates.activeSemester)
  );
  const [semesterIiiGpa, setSemesterIiiGpa] = useState<string>(
    () => activeSemesterSnapshot?.summary?.semesterIiiGpa || ''
  );
  const [cgpaUpToSemesterIii, setCgpaUpToSemesterIii] = useState<string>(
    () => activeSemesterSnapshot?.summary?.cgpaUpToSemesterIii || ''
  );

  const [identityConfirmed, setIdentityConfirmed] = useState<boolean>(false);
  const [humanValuesConfirmed, setHumanValuesConfirmed] = useState<boolean>(false);
  const [gpaReviewedForFeedback, setGpaReviewedForFeedback] = useState<boolean>(false);
  const [finalChecklistConfirmed, setFinalChecklistConfirmed] = useState<boolean>(false);
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);

  const [validationAttempted, setValidationAttempted] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  // Idempotent submission state — preserves exact UUID on retry!
  const [activeSubmissionId, setActiveSubmissionId] = useState<string>(() => generateUuid());
  const [submitState, setSubmitState] = useState<'idle' | 'submitting' | 'saved_morph' | 'pending_retry' | 'committed' | 'error'>('idle');
  const [submitErrorMsg, setSubmitErrorMsg] = useState<string | null>(null);
  const [submitErrorCode, setSubmitErrorCode] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SubmissionCommitReceipt | null>(null);

  // Warn before accidental refresh when there are unsaved edits or a pending retry
  useEffect(() => {
    const shouldWarn =
      submitState === 'pending_retry' ||
      (submitState !== 'committed' && (isDirty || Boolean(selectedFileName)));
    if (!shouldWarn) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, selectedFileName, submitState]);

  // Sync carried-forward values when the active semester's latest snapshot changes after reload
  // Reset draft & local preview immediately if Admin changes ACTIVE_SEMESTER while student tab is open
  const prevSnapIdRef = useRef<string | null>(activeSemesterSnapshot?.history.submissionId || null);
  const prevActiveSemRef = useRef<SemesterCode>(gates.activeSemester);
  useEffect(() => {
    if (prevActiveSemRef.current !== gates.activeSemester) {
      prevActiveSemRef.current = gates.activeSemester;
      void clearSelectedFileState();
      const snap = latestBySemester[gates.activeSemester] || null;
      prevSnapIdRef.current = snap?.history.submissionId || null;
      setSubjects(buildRowsFromSnapshot(snap, gates.activeSemester));
      setSemesterIiiGpa(snap?.summary?.semesterIiiGpa || '');
      setCgpaUpToSemesterIii(snap?.summary?.cgpaUpToSemesterIii || '');
      setIdentityConfirmed(false);
      setHumanValuesConfirmed(false);
      setGpaReviewedForFeedback(false);
      setFinalChecklistConfirmed(false);
      setConsentAccepted(false);
      setValidationAttempted(false);
      setIsDirty(false);
      setActiveSubmissionId(generateUuid());
      setSubmitState('idle');
      setSubmitErrorMsg(null);
      setSubmitErrorCode(null);
      setReceipt(null);
      return;
    }
    const newId = activeSemesterSnapshot?.history.submissionId || null;
    if (newId !== prevSnapIdRef.current && submitState === 'idle') {
      prevSnapIdRef.current = newId;
      setSubjects(buildRowsFromSnapshot(activeSemesterSnapshot, selectedSemester));
      setSemesterIiiGpa(activeSemesterSnapshot?.summary?.semesterIiiGpa || '');
      setCgpaUpToSemesterIii(activeSemesterSnapshot?.summary?.cgpaUpToSemesterIii || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gates.activeSemester, activeSemesterSnapshot?.history.submissionId, selectedSemester]);

  // Memory/worker cleanup on unmount
  useEffect(() => {
    return () => {
      if (cleanupRef.current) {
        void cleanupRef.current();
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    };
  }, []);

  const clearSelectedFileState = async () => {
    if (cleanupRef.current) {
      await cleanupRef.current();
      cleanupRef.current = null;
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setSelectedFile(null);
    setSelectedFileName('');
    setEnhancedPreviewUrl(null);
    setRescanning(false);
    setMobilePreviewOpen(false);
    setExtractionProgress(null);
    setExtractionError(null);
    setExtractedMeta(null);
    setShowRawPreview(false);
  };

  const applyExtractionResult = (res: ExtractedDocumentResult, label: string) => {
    setExtractedMeta(res);
    setSelectedFileName(label);
    setSubjects(res.subjects);
    setIsDirty(true);
    if (res.extractedGpa) {
      setSemesterIiiGpa(res.extractedGpa);
    } else if (res.extractedGpaRaw) {
      setSemesterIiiGpa(res.extractedGpaRaw); // Keep visible so validation rejects out-of-range without auto-correcting
    }
    setGpaReviewedForFeedback(false);
    setFinalChecklistConfirmed(false);
    setHumanValuesConfirmed(false);
    if (submitState === 'committed') {
      setSubmitState('idle');
      setReceipt(null);
      setActiveSubmissionId(generateUuid());
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    await clearSelectedFileState();

    const ext = file.name.toLowerCase().split('.').pop() || '';
    const allowedExt = ['pdf', 'jpg', 'jpeg', 'png'];
    const allowedMime = ['application/pdf', 'image/jpeg', 'image/png'];
    if (!allowedExt.includes(ext) && !allowedMime.includes(file.type.toLowerCase())) {
      setExtractionError('Unsupported file format. Select a PDF, JPG/JPEG, or PNG marksheet.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size > maxFileSizeMb * 1024 * 1024) {
      setExtractionError(`Selected file exceeds the ${maxFileSizeMb} MB local-processing limit.`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    // Retain local File reference strictly in memory for side-by-side preview until Clear/Replace/COMMITTED/unmount
    setSelectedFile(file);
    setSelectedFileName(file.name);
    setExtractionError(null);
    setExtractionProgress({ stage: 'validating', label: 'Preparing local file reader…', percent: 10 });

    try {
      const handle = await extractMarksheetLocally(file, semesterSubjectMaster, (p) => {
        setExtractionProgress(p);
      });
      cleanupRef.current = handle.cleanup;
      setEnhancedPreviewUrl(handle.enhancedPreviewUrl);
      applyExtractionResult(handle.result, file.name);
      // Clear raw file input element reference while keeping in-memory File for preview pane
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read this file locally.';
      setExtractionError(`Local extraction failed: ${msg}. You can still read the preview on the left and enter your values manually.`);
      setExtractionProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRotateAndRescan = async (rotationDeg: number) => {
    if (!selectedFile || rescanning) return;
    setRescanning(true);
    setExtractionError(null);
    setExtractionProgress({
      stage: 'ocr_load',
      label: `Re-scanning at ${rotationDeg}° with deskew & adaptive OCR…`,
      percent: 18,
    });
    try {
      if (cleanupRef.current) {
        await cleanupRef.current();
        cleanupRef.current = null;
      }
      setEnhancedPreviewUrl(null);
      const handle = await extractMarksheetLocally(
        selectedFile,
        semesterSubjectMaster,
        (p) => setExtractionProgress(p),
        { manualRotationDeg: rotationDeg }
      );
      cleanupRef.current = handle.cleanup;
      setEnhancedPreviewUrl(handle.enhancedPreviewUrl);
      applyExtractionResult(handle.result, selectedFile.name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to re-scan this file locally.';
      setExtractionError(`Re-scan failed: ${msg}`);
      setExtractionProgress(null);
    } finally {
      setRescanning(false);
    }
  };

  const handleRunSample = (sampleId: string) => {
    setSelectedFile(null);
    setEnhancedPreviewUrl(null);
    const result = runSampleMarksheetCase(sampleId, semesterSubjectMaster);
    applyExtractionResult(result, result.sourceLabel);
    setExtractionProgress({ stage: 'done', label: 'Sample marksheet parsed through the local extraction pipeline.', percent: 100 });
    setExtractionError(null);
  };

  const updateSubject = (courseCode: string, patch: Partial<EditableSubjectRow>) => {
    setIsDirty(true);
    setSubjects((prev) =>
      prev.map((row) => {
        if (row.courseCode !== courseCode) return row;
        const next = { ...row, ...patch };
        // Clear incompatible fields automatically when switching status
        if (patch.resultStatus === 'PRESENT' || patch.resultStatus === 'NOT_ATTENDED') {
          next.verifiedGrade = '';
          next.verifiedGradePoint = '';
          next.officialStatusCode = '';
        } else if (
          patch.resultStatus === 'ABSENT' ||
          patch.resultStatus === 'WITHDREW' ||
          patch.resultStatus === 'OTHER_OFFICIAL_STATUS'
        ) {
          next.verifiedGrade = '';
          next.verifiedGradePoint = '';
          if (patch.resultStatus === 'ABSENT' && !next.officialStatusCode) {
            next.officialStatusCode = 'AB';
          } else if (patch.resultStatus === 'WITHDREW' && !next.officialStatusCode) {
            next.officialStatusCode = 'W';
          }
        }
        return next;
      })
    );
    if (submitState === 'error') {
      setSubmitState('idle');
      setSubmitErrorMsg(null);
    }
  };

  // Identity cross-check
  const ocrReg = extractedMeta?.extractedRegisterNumber || '';
  const ocrName = extractedMeta?.extractedName || '';
  const regMatches = identityStringsMatch(roster.registerNumberText, ocrReg, true);
  const nameMatches = identityStringsMatch(roster.officialName, ocrName, false);
  const identityMismatchBlocking = Boolean(ocrReg && !regMatches);

  const validation = useMemo(
    () =>
      validateFullSubmission({
        subjects,
        subjectMaster,
        semesterIiiGpa,
        cgpaUpToSemesterIii,
        identityConfirmed,
        humanValuesConfirmed,
        identityMismatchBlocking,
        consentAccepted,
        finalChecklistConfirmed,
      }),
    [
      subjects,
      subjectMaster,
      semesterIiiGpa,
      cgpaUpToSemesterIii,
      identityConfirmed,
      humanValuesConfirmed,
      identityMismatchBlocking,
      consentAccepted,
      finalChecklistConfirmed,
    ]
  );

  const gpaCheck = useMemo(() => parseAcademicSummaryValue(semesterIiiGpa), [semesterIiiGpa]);
  const cgpaCheck = useMemo(() => parseAcademicSummaryValue(cgpaUpToSemesterIii), [cgpaUpToSemesterIii]);

  const personalRank = useMemo(
    () => getReleasedRankForStudent(configs, roster.registerNumberText),
    [configs, roster.registerNumberText]
  );

  const feedbackEvaluation = useMemo(() => {
    if (!gpaReviewedForFeedback && submitState !== 'committed') return null;
    return evaluateGpaFeedback(semesterIiiGpa, subjects, roster.officialName);
  }, [gpaReviewedForFeedback, submitState, semesterIiiGpa, subjects, roster.officialName]);

  const masterByCode = useMemo(() => new Map(subjectMaster.map((m) => [m.courseCode, m])), [subjectMaster]);

  const handleSubmit = async () => {
    setValidationAttempted(true);
    if (editingClosed) {
      setSubmitState('error');
      setSubmitErrorCode('EDITING_CLOSED');
      setSubmitErrorMsg(
        gates.deadlinePassed
          ? 'The optional deadline for submissions has passed.'
          : 'Submissions are currently paused by the class admin.'
      );
      return;
    }
    if (!validation.valid) {
      setSubmitState('error');
      setSubmitErrorCode('VALIDATION_FAILED');
      setSubmitErrorMsg(`Fix ${validation.errors.length} validation item(s) highlighted above before submitting.`);
      const firstTargetId = !identityConfirmed
        ? 'check-identity'
        : !humanValuesConfirmed && subjects.some((s) => s.courseType === 'HUMAN_VALUES')
          ? 'check-human-values'
          : subjects.some((s) => s.courseType === 'OPTIONAL' && s.resultStatus === 'NOT_ATTENDED' && !s.explicitlyConfirmed)
            ? 'check-optional-not-attended'
            : Object.keys(validation.subjectErrors).length > 0
              ? 'step-3'
              : !gpaCheck.valid || !cgpaCheck.valid
                ? 'step-4'
                : 'check-final-consent';
      document.getElementById(firstTargetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const attemptId = activeSubmissionId;
    setSubmitState('submitting');
    setSubmitErrorMsg(null);
    setSubmitErrorCode(null);

    try {
      await onEnsureFreshAuth();
      const commitReceipt = await submitStudentResultAtomically({
        submissionId: attemptId,
        baseSubmissionId: activeSemesterSnapshot?.history.submissionId || null,
        baseRevisionNo: activeSemesterSnapshot?.history.revisionNo || 0,
        roster,
        subjects,
        unmatchedCourses: extractedMeta?.unmatchedCourses || [],
        extractedIdentity: {
          name: ocrName,
          nameConfidence: extractedMeta?.extractedNameConfidence || '',
          registerNumber: ocrReg,
          registerConfidence: extractedMeta?.extractedRegisterConfidence || '',
          gpaRaw: extractedMeta?.extractedGpaRaw || '',
          gpaConfidence: extractedMeta?.extractedGpaConfidence || '',
        },
        semester: selectedSemester,
        semesterIiiGpa: gpaCheck.normalized,
        cgpaUpToSemesterIii: cgpaCheck.normalized,
        consentVersion: activeConsentVersion,
        provisionalResultFlag: provisionalFlag,
      });

      setReceipt(commitReceipt);
      setSubmitState('saved_morph');
      setIsDirty(false);
      setGpaReviewedForFeedback(true);
      onTriggerCelebrate?.();

      // Clear local File, canvas, object URL & input references immediately after confirmed COMMITTED success
      await clearSelectedFileState();
      await onRefreshSnapshot();
      await new Promise((r) => setTimeout(r, 360));
      setSubmitState('committed');
      requestAnimationFrame(() => receiptHeadingRef.current?.focus());
    } catch (err) {
      if (err instanceof SubmissionError) {
        setSubmitErrorCode(err.code);
        setSubmitErrorMsg(err.message);
        if (err.code === 'NETWORK_PENDING') {
          setSubmitState('pending_retry');
          return;
        }
        // Preserve activeSubmissionId across retryable errors; only rotate after COMMITTED or explicit reset
        setSubmitState('error');
      } else {
        setSubmitState('pending_retry');
        setSubmitErrorCode('NETWORK_PENDING');
        setSubmitErrorMsg('Submission could not be confirmed yet. Retry safely using the same Submission ID.');
      }
    }
  };

  const handleStartNewRevision = () => {
    setActiveSubmissionId(generateUuid());
    setSubmitState('idle');
    setIsDirty(false);
    setReceipt(null);
    setSubmitErrorMsg(null);
    setSubmitErrorCode(null);
    setValidationAttempted(false);
    setIdentityConfirmed(false);
    setHumanValuesConfirmed(false);
    setFinalChecklistConfirmed(false);
    setConsentAccepted(false);
    setSubjects(buildRowsFromSnapshot(activeSemesterSnapshot, selectedSemester));
    setSemesterIiiGpa(activeSemesterSnapshot?.summary?.semesterIiiGpa || '');
    setCgpaUpToSemesterIii(activeSemesterSnapshot?.summary?.cgpaUpToSemesterIii || '');
  };

  const handleAddCustomSubject = () => {
    const code = customCourseCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{2,24}$/.test(code)) return;
    if (subjects.some((s) => s.courseCode === code)) return;
    setSubjects((prev) => [
      ...prev,
      {
        courseCode: code,
        courseName: customCourseName.trim() || 'Additional course',
        courseType: 'REGULAR',
        resultStatus: 'GRADED',
        officialStatusCode: '',
        verifiedGrade: '',
        verifiedGradePoint: '',
        ocrGrade: '',
        ocrGradePoint: '',
        ocrRawCode: '',
        ocrConfidence: '',
        extractionMethod: 'MANUAL',
        lowConfidenceReason: '',
        detectedInDoc: false,
        explicitlyConfirmed: true,
      },
    ]);
    setCustomCourseCode('');
    setCustomCourseName('');
  };

  const handleIncludeUnmatched = (u: {
    rawCourseCode: string;
    normalizedCourseCode: string;
    rawCourseName: string;
    rawGrade: string;
    rawGradePoint: string;
    extractionMethod: EditableSubjectRow['extractionMethod'];
    confidence: string;
  }) => {
    const code = (u.normalizedCourseCode || u.rawCourseCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{2,24}$/.test(code)) return;
    if (subjects.some((s) => s.courseCode === code)) return;
    setSubjects((prev) => [
      ...prev,
      {
        courseCode: code,
        courseName: u.rawCourseName.trim() || 'Detected course',
        courseType: 'REGULAR',
        resultStatus: 'GRADED',
        officialStatusCode: '',
        verifiedGrade: u.rawGrade.trim(),
        verifiedGradePoint: u.rawGradePoint.trim(),
        ocrGrade: u.rawGrade.trim(),
        ocrGradePoint: u.rawGradePoint.trim(),
        ocrRawCode: u.rawCourseCode,
        ocrConfidence: u.confidence,
        extractionMethod: u.extractionMethod,
        lowConfidenceReason: 'Added from detected marksheet rows — verify grade and grade point carefully.',
        detectedInDoc: true,
        explicitlyConfirmed: true,
      },
    ]);
  };

  const displayRegister = () => {
    const full = roster.registerNumberText;
    if (commonPrefixVerified && !roster.registerFormatException && full.startsWith(KNOWN_COMMON_PREFIX)) {
      const suffix = full.slice(KNOWN_COMMON_PREFIX.length);
      return (
        <span className="font-mono tabular-nums text-[var(--color-ink)]">
          <span className="text-[var(--color-ink-muted)]">{KNOWN_COMMON_PREFIX}</span>
          <span className="font-semibold">{suffix}</span>
        </span>
      );
    }
    return <span className="font-mono font-semibold tabular-nums text-[var(--color-ink)]">{full}</span>;
  };

  const readySubjectsCount = subjects.filter(
    (s) => s.resultStatus !== '' && !validation.subjectErrors[s.courseCode]?.length
  ).length;

  // Committed Success Screen
  if (submitState === 'committed' && receipt) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: LUXURY_EASE }}
        className="mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-14 space-y-6"
      >
        <HolidayConfettiBurst triggerKey={receipt.submissionId} />
        <section className="luxury-card-elevated relative overflow-hidden rounded-3xl border border-[var(--color-ok-border)] p-6 sm:p-9 space-y-6">
          <img
            src={studentBannerImg}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
          />
          <div className="relative z-10 flex items-start gap-4">
            <div className="h-12 w-12 shrink-0 rounded-xl bg-[var(--color-ok-soft)] border border-[var(--color-ok-border)] flex items-center justify-center text-[var(--color-ok)]">
              <AnimatedCheckmark className="h-7 w-7" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-medium text-[var(--color-ok)] tabular-nums">
                Saved · Revision {receipt.revisionNo}
                {receipt.replayed ? ' · Replay receipt' : ''}
              </p>
              <h1
                ref={receiptHeadingRef}
                tabIndex={-1}
                className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--color-ink)] outline-none"
              >
                All saved and tucked away
              </h1>
              <p className="text-sm text-[var(--color-ink-secondary)] leading-relaxed">
                Your Semester {selectedSemester} copy is safely recorded and your local preview has been cleared. Wishing you a warm, happy 2027 ahead.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-4 sm:p-5">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
                Sem {selectedSemester} GPA
              </p>
              <p className="font-display text-4xl sm:text-5xl font-semibold text-[var(--color-accent)] tabular-nums mt-1">
                {semesterIiiGpa}
              </p>
            </div>
            <div className="border-l border-[var(--color-line)] pl-4 sm:pl-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
                CGPA to Sem {selectedSemester}
              </p>
              <p className="font-display text-4xl sm:text-5xl font-semibold text-[var(--color-ink)] tabular-nums mt-1">
                {cgpaUpToSemesterIii}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[var(--color-line)] text-sm">
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Student</dt>
              <dd className="font-medium text-[var(--color-ink)] mt-0.5">{roster.officialName}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Register Number</dt>
              <dd className="mt-0.5">{displayRegister()}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Confirmed At</dt>
              <dd className="font-mono text-xs text-[var(--color-ink)] mt-1 tabular-nums">
                {formatUtcInTimezone(receipt.committedAtUtc, displayTimezone)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-ink-muted)]">Receipt ID</dt>
              <dd className="font-mono text-xs text-[var(--color-ink-secondary)] mt-1 break-all">
                {receipt.submissionId}
              </dd>
            </div>
          </dl>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            {!editingClosed && (
              <SpringButton
                type="button"
                onClick={handleStartNewRevision}
                className="min-h-[44px] px-5 py-2.5 text-sm font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                Create a new revision
              </SpringButton>
            )}
          </div>
        </section>

        {feedbackEvaluation && <GpaFeedbackCard feedback={feedbackEvaluation} />}
      </motion.div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 pt-6 sm:pt-8 pb-32 lg:pb-12 space-y-6">
      {/* Live Class Announcement Banner (managed in Admin Config) */}
      <AnimatePresence>
        {showAnnouncement && (
          <motion.div
            key={`announce-${announcementLevel}-${announcementText.slice(0, 24)}`}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: LUXURY_EASE }}
            role={announcementLevel === 'URGENT' ? 'alert' : 'status'}
            className={`rounded-2xl border px-4 py-3.5 sm:px-5 flex items-start justify-between gap-3 ${
              announcementLevel === 'URGENT'
                ? 'border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] text-[var(--color-bad)]'
                : announcementLevel === 'WARN'
                  ? 'border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] text-[var(--color-warn)]'
                  : 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Megaphone className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.1em]">
                  {announcementLevel === 'URGENT'
                    ? 'Urgent Class Notice'
                    : announcementLevel === 'WARN'
                      ? 'Important Update'
                      : 'Class Announcement'}
                </p>
                <p className="text-sm text-[var(--color-ink)] leading-relaxed break-words">
                  {announcementText}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissedAnnouncement(announcementText);
                try {
                  window.sessionStorage.setItem('result_vault_dismissed_announcement', announcementText);
                } catch {
                  // ignore storage errors
                }
              }}
              aria-label="Dismiss announcement"
              className="p-1.5 rounded-lg text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:bg-white/5 cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Panoramic Winter Banner Header (Locked to Admin Active Semester) */}
      <div className="relative overflow-hidden rounded-3xl border border-[var(--color-accent-border)] bg-gradient-to-r from-[#0a2118] to-[#050e0b] px-6 py-7 sm:px-8 sm:py-8">
        <img
          src={studentBannerImg}
          alt="Frosted evergreen pine needles glowing with warm winter bokeh lights"
          referrerPolicy="no-referrer"
          decoding="async"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-35"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050e0b]/90 via-[#050e0b]/70 to-[#050e0b]/45"
        />
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-[var(--color-accent)] tabular-nums">
              Semester {selectedSemester} · {activeSemesterSnapshot ? `Revision ${activeSemesterSnapshot.history.revisionNo} saved` : 'First entry'}
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-semibold tracking-tight text-[var(--color-ink)] leading-[1.06]">
              Check your marksheet
            </h1>
          </div>
          <div className="text-xs font-mono tabular-nums text-left sm:text-right space-y-0.5 rounded-xl border border-[var(--color-line)] bg-[#050e0b]/60 backdrop-blur-md px-3.5 py-2.5">
            <p className={editingClosed ? 'font-semibold text-[var(--color-bad)]' : 'font-semibold text-[var(--color-ok)]'}>
              {editingClosed
                ? gates.deadlinePassed
                  ? 'Deadline passed'
                  : 'Submissions paused'
                : 'Open now'}
            </p>
            <p className="text-[var(--color-ink-secondary)]">
              {deadlineDate
                ? `Due: ${formatUtcInTimezone(deadlineDate, displayTimezone)}`
                : 'No deadline set'}
            </p>
          </div>
        </div>
      </div>

      {/* Released Personal Class Standing Card (privacy-safe: only this student's own rank + class aggregates) */}
      <AnimatePresence>
        {personalRank.released && (personalRank.gpa || personalRank.cgpa) && (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.32, ease: LUXURY_EASE }}
            className="luxury-card rounded-2xl p-5 sm:p-6 border-[var(--color-accent-border)] space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Trophy className="h-5 w-5 text-[var(--color-accent)] shrink-0" />
                <div>
                  <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
                    Your class standing
                  </h2>
                  <p className="text-xs text-[var(--color-ink-secondary)]">
                    Private view for {roster.officialName} — classmates&apos; individual scores stay hidden.
                  </p>
                </div>
              </div>
              <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--color-accent)]">
                Semester {personalRank.semester} released
              </span>
            </div>

            <div className={`grid grid-cols-1 ${personalRank.gpa && personalRank.cgpa ? 'sm:grid-cols-2' : ''} gap-4`}>
              {personalRank.gpa && (
                <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/75 p-4 space-y-2">
                  <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
                    Semester {personalRank.semester} GPA Rank
                  </p>
                  {personalRank.gpa.rank !== null ? (
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-display text-4xl font-semibold text-[var(--color-accent)] tabular-nums">
                        #{personalRank.gpa.rank}
                      </span>
                      <span className="font-mono text-xs text-[var(--color-ink-secondary)] tabular-nums">
                        of {personalRank.gpa.totalRanked} ranked
                        {personalRank.gpa.isTied ? ' (tied)' : ''}
                      </span>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-[var(--color-warn)]">
                      Unranked — awaiting official GPA
                    </p>
                  )}
                  <p className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums">
                    Class Top {personalRank.gpa.topScore} · Class Avg {personalRank.gpa.avgScore}
                  </p>
                </div>
              )}

              {personalRank.cgpa && (
                <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/75 p-4 space-y-2">
                  <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
                    Overall CGPA Rank
                  </p>
                  {personalRank.cgpa.rank !== null ? (
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-display text-4xl font-semibold text-[var(--color-accent)] tabular-nums">
                        #{personalRank.cgpa.rank}
                      </span>
                      <span className="font-mono text-xs text-[var(--color-ink-secondary)] tabular-nums">
                        of {personalRank.cgpa.totalRanked} ranked
                        {personalRank.cgpa.isTied ? ' (tied)' : ''}
                      </span>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-[var(--color-warn)]">
                      Unranked — awaiting official CGPA
                    </p>
                  )}
                  <p className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums">
                    Class Top {personalRank.cgpa.topScore} · Class Avg {personalRank.cgpa.avgScore}
                  </p>
                </div>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Semester-scoped animated workspace */}
      <AnimatePresence mode="wait">
      <motion.div
        key={selectedSemester}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.24, ease: LUXURY_EASE }}
        className="space-y-6"
      >

      {/* Sticky interactive section progress rail with live completion bar */}
      {(() => {
        const steps = [
          {
            href: '#step-1',
            label: '01 Identity',
            done: identityConfirmed && !identityMismatchBlocking,
          },
          {
            href: '#step-2',
            label: '02 Marksheet',
            done: Boolean(selectedFileName || activeSemesterSnapshot),
          },
          {
            href: '#step-3',
            label: `03 Subjects (${readySubjectsCount}/${subjects.length})`,
            done: subjects.length > 0 && readySubjectsCount === subjects.length,
          },
          {
            href: '#step-4',
            label: '04 GPA & CGPA',
            done: gpaCheck.valid && cgpaCheck.valid,
          },
          {
            href: '#step-5',
            label: '05 Submit',
            done: finalChecklistConfirmed && consentAccepted,
          },
        ];
        const doneCount = steps.filter((s) => s.done).length;
        return (
          <nav
            aria-label="Verification steps"
            className="step-rail-glass sticky top-[66px] z-30 -mx-4 px-4 sm:mx-0 sm:px-4 rounded-xl border border-[var(--color-line)] pt-2.5 pb-2 text-xs shadow-sm"
          >
            <div className="flex items-center justify-between gap-x-4 gap-y-2 overflow-x-auto no-scrollbar pb-2">
              {steps.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(item.href.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className={`inline-flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors duration-150 py-0.5 ${
                    item.done
                      ? 'text-[var(--color-ok)] font-medium'
                      : 'text-[var(--color-ink-muted)] hover:text-[var(--color-accent)]'
                  }`}
                >
                  {item.done && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                  <span>{item.label}</span>
                </a>
              ))}
            </div>
            <div className="h-[2px] w-full rounded-full bg-[var(--color-line)] overflow-hidden">
              <motion.div
                className="h-full origin-left rounded-full bg-gradient-to-r from-[var(--color-ok)] via-[var(--color-accent)] to-[var(--color-accent-hover)]"
                initial={{ scaleX: 0 }}
                animate={{ scaleX: doneCount / steps.length }}
                transition={LUXURY_SPRING}
              />
            </div>
          </nav>
        );
      })()}

      {/* Paused / Optional Deadline Alert */}
      {editingClosed && (
        <div
          role="alert"
          className="animate-error-shake rounded-2xl border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] p-5 flex items-start gap-3"
        >
          <ShieldAlert className="h-5 w-5 text-[var(--color-bad)] shrink-0 mt-0.5" />
          <div className="text-sm text-[var(--color-bad)] space-y-1.5">
            <p className="font-semibold">
              {gates.deadlinePassed ? 'The optional deadline has passed' : 'Submissions are paused right now'}
            </p>
            <p className="text-xs leading-relaxed text-[var(--color-ink-secondary)]">
              You can still preview and test local marksheet OCR while saving is paused.
            </p>
            <ul className="list-disc list-inside text-xs space-y-0.5">
              {gates.blockingReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Step 1: Canonical Identity */}
      <section id="step-1" className="scroll-mt-[132px] luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
            01. Confirm your identity
          </h2>
          <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">Class roster</span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-5 py-4 border-y border-[var(--color-line)]">
          <div>
            <dt className="text-xs text-[var(--color-ink-muted)]">Official name</dt>
            <dd className="text-base font-semibold text-[var(--color-ink)] mt-0.5">{roster.officialName}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--color-ink-muted)]">Register number (text)</dt>
            <dd className="text-base mt-0.5">{displayRegister()}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--color-ink-muted)]">Approved email</dt>
            <dd className="text-sm text-[var(--color-ink-secondary)] mt-1 break-all">{roster.collegeEmailLowercase}</dd>
          </div>
        </dl>

        {(ocrReg || ocrName) && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-3 ${
              identityMismatchBlocking
                ? 'border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] text-[var(--color-bad)]'
                : !nameMatches
                  ? 'border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] text-[var(--color-warn)]'
                  : 'border-[var(--color-ok-border)] bg-[var(--color-ok-soft)] text-[var(--color-ok)]'
            }`}
          >
            {identityMismatchBlocking || !nameMatches ? (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <p className="font-semibold">
                {identityMismatchBlocking
                  ? 'Identity mismatch detected — submission paused'
                  : !nameMatches
                    ? 'Name spelling differs slightly from roster — review carefully'
                    : 'Extracted identity matches your roster record'}
              </p>
              <p className="font-mono text-xs tabular-nums">
                From file: {ocrName || 'not detected'} · {ocrReg || 'not detected'}
              </p>
              {identityMismatchBlocking && (
                <p className="text-xs">
                  Select your own marksheet file. Students cannot change the canonical register number to another student’s number.
                </p>
              )}
            </div>
          </div>
        )}

        <div id="check-identity" className="scroll-mt-[136px]">
          <SpringCheckbox
            checked={identityConfirmed}
            onChange={setIdentityConfirmed}
            className={validationAttempted && !identityConfirmed ? 'rounded-xl px-2.5 bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)]' : ''}
          >
            I confirm that the official name and register number above belong to me. (If a spelling fix is needed, request an admin roster update.)
          </SpringCheckbox>
        </div>
        {validationAttempted && !identityConfirmed && (
          <p className="text-xs text-[var(--color-bad)] font-medium">
            Confirm your canonical roster details to continue.
          </p>
        )}
      </section>

      {/* Step 2: Select Marksheet File (Local Processing Only) */}
      <section id="step-2" className="scroll-mt-[132px] luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
              02. Upload marksheet locally
            </h2>
            <p className="text-sm text-[var(--color-ink-secondary)]">
              PDF, JPG, or PNG up to {maxFileSizeMb} MB. Auto-deskewed and read inside your browser — never uploaded.
            </p>
          </div>
          {activeSemesterSnapshot && !selectedFileName && (
            <span className="text-xs font-mono text-[var(--color-accent)] whitespace-nowrap">
              Sem {selectedSemester} Rev {activeSemesterSnapshot.history.revisionNo} loaded
            </span>
          )}
        </div>

        <div className="rounded-xl border border-dashed border-[var(--color-line-strong)] bg-[var(--color-canvas)]/70 p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <FileText className="h-5 w-5 text-[var(--color-accent)] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-semibold text-[var(--color-ink)] truncate">
                {selectedFileName || 'No marksheet selected'}
              </p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                {extractedMeta
                  ? `${extractedMeta.method} · ${extractedMeta.pageCount}p · ${extractedMeta.subjects.filter((s) => s.detectedInDoc).length}/${extractedMeta.subjects.length} matched`
                  : activeSemesterSnapshot
                    ? 'Select a file only if you want to re-run local OCR.'
                    : 'Digital PDFs read exact text; photos run deskew + two-pass OCR.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap w-full sm:w-auto">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={handleFileChange}
              aria-label="Select marksheet file"
              className="hidden"
              id="marksheet-file-input"
            />
            <label
              htmlFor="marksheet-file-input"
              className="btn-motion btn-gold px-5 py-2.5 text-sm rounded-xl whitespace-nowrap cursor-pointer min-h-[44px] inline-flex items-center justify-center flex-1 sm:flex-none"
            >
              {selectedFileName ? 'Replace file' : 'Select marksheet'}
            </label>
            {selectedFileName && (
              <button
                type="button"
                onClick={() => void clearSelectedFileState()}
                className="btn-motion px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink-secondary)] border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] hover:text-[var(--color-ink)] rounded-xl transition-colors inline-flex items-center gap-1.5 min-h-[44px] cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Local OCR Engine Diagnostics Strip */}
        {extractedMeta?.ocrStats && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-4 py-2.5 text-xs font-mono tabular-nums text-[var(--color-accent)]">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-3.5 w-3.5" />
              Deskew {extractedMeta.ocrStats.skewAngleDeg >= 0 ? '+' : ''}
              {extractedMeta.ocrStats.skewAngleDeg.toFixed(1)}°
            </span>
            <span className="text-[var(--color-ink-secondary)]">
              {extractedMeta.ocrStats.passesRun} {extractedMeta.ocrStats.passesRun === 1 ? 'pass' : 'passes'}
            </span>
            {typeof extractedMeta.ocrStats.pass1Confidence === 'number' && (
              <span className="text-[var(--color-ink-secondary)]">
                P1 {Math.round(extractedMeta.ocrStats.pass1Confidence)}%
                {typeof extractedMeta.ocrStats.pass2Confidence === 'number'
                  ? ` · P2 ${Math.round(extractedMeta.ocrStats.pass2Confidence)}%`
                  : ''}
              </span>
            )}
            {Boolean(extractedMeta.ocrStats.matchedFromPass2) && (
              <span className="text-[var(--color-ok)] font-medium">
                +{extractedMeta.ocrStats.matchedFromPass2} recovered
              </span>
            )}
          </div>
        )}

        {extractionProgress && extractionProgress.stage !== 'done' && (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-center justify-between text-xs text-[var(--color-ink-secondary)]">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" />
                {extractionProgress.label}
              </span>
              <span className="font-mono tabular-nums">{extractionProgress.percent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--color-surface-subtle)] overflow-hidden">
              <div
                className="h-full bg-[var(--color-accent)] transition-all duration-200"
                style={{ width: `${extractionProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {extractionError && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] px-4 py-3 text-sm text-[var(--color-bad)]"
          >
            {extractionError}
          </div>
        )}

        {extractedMeta?.hasAsteriskFootnote && (
          <div className="rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-3 text-xs text-[var(--color-warn)] flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{OFFICIAL_LEGEND_NOTES['*']}</span>
          </div>
        )}

        {extractedMeta && extractedMeta.warnings.length > 0 && (
          <div className="rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-3 space-y-1">
            <p className="text-xs font-semibold text-[var(--color-warn)]">Extraction notes — review carefully</p>
            <ul className="list-disc list-inside text-xs text-[var(--color-warn)] space-y-0.5">
              {extractedMeta.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {extractedMeta && extractedMeta.rawLinesPreview.length > 0 && (
          <div className="border-t border-[var(--color-line)] pt-3">
            <button
              type="button"
              onClick={() => setShowRawPreview((v) => !v)}
              className="inline-flex items-center gap-2 text-xs font-medium text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] cursor-pointer"
            >
              <span>View raw extracted text ({extractedMeta.rawLinesPreview.length} lines · local only)</span>
              {showRawPreview ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {showRawPreview && (
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-3 font-mono text-[11px] leading-relaxed text-[var(--color-ink-secondary)] whitespace-pre-wrap break-words">
                {extractedMeta.rawLinesPreview.join('\n')}
              </pre>
            )}
          </div>
        )}

        {/* Built-in Sample Marksheet Tester */}
        <div className="border-t border-[var(--color-line)] pt-4">
          <button
            type="button"
            onClick={() => setShowSampleTester((v) => !v)}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] cursor-pointer"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>Sample marksheet tester (synthetic edge cases)</span>
            {showSampleTester ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showSampleTester && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {SAMPLE_MARKSHEET_CASES.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleRunSample(sc.id)}
                  className="text-left rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] hover:border-[var(--color-accent-border)] hover:bg-[var(--color-accent-soft)] p-3.5 transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-xs font-semibold text-[var(--color-ink)]">{sc.label}</p>
                  <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">{sc.description}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Side-by-Side Local Preview (desktop sticky / mobile collapsible) + Editable Subject Review & GPA */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:items-start">
        {/* Mobile Collapsible Preview Toggle */}
        <div className="lg:hidden space-y-2">
          <button
            type="button"
            onClick={() => setMobilePreviewOpen((v) => !v)}
            className="btn-motion w-full min-h-[46px] px-4 py-3 rounded-xl luxury-card flex items-center justify-between text-sm font-medium text-[var(--color-ink)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              {mobilePreviewOpen ? <EyeOff className="h-4 w-4 text-[var(--color-accent)]" /> : <Eye className="h-4 w-4 text-[var(--color-accent)]" />}
              <span>{mobilePreviewOpen ? 'Hide marksheet preview' : 'Show marksheet preview'}</span>
            </span>
            <span className="text-[11px] font-mono text-[var(--color-ink-muted)]">
              {selectedFile ? 'Orig / OCR' : 'No file'}
            </span>
          </button>
          <AnimatePresence initial={false}>
            {mobilePreviewOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.28, ease: LUXURY_EASE }}
                className="overflow-hidden"
              >
                <MarksheetPreviewPane
                  file={selectedFile}
                  enhancedPreviewUrl={enhancedPreviewUrl}
                  onRotateAndRescan={handleRotateAndRescan}
                  rescanning={rescanning}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Desktop Sticky Left Local Preview Pane */}
        <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20 space-y-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Local marksheet preview
            </h2>
            <span className="text-[11px] font-mono text-[var(--color-ink-muted)]">
              Orig / OCR · Rotate &amp; re-scan
            </span>
          </div>
          <MarksheetPreviewPane
            file={selectedFile}
            enhancedPreviewUrl={enhancedPreviewUrl}
            onRotateAndRescan={handleRotateAndRescan}
            rescanning={rescanning}
          />
        </div>

        {/* Right Editable Result Form */}
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {/* Step 3: Subject Review Matrix */}
          <section id="step-3" className="scroll-mt-[132px] luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
                  03. Review your subjects
                </h2>
                <p className="text-sm text-[var(--color-ink-secondary)]">
                  Grade and grade point are verified separately so nothing is guessed.
                </p>
              </div>
              <span className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums shrink-0">
                {subjects.length} courses
              </span>
            </div>

            <div className="divide-y divide-[var(--color-line)]">
              {subjects.map((row) => {
                const master = masterByCode.get(row.courseCode);
                const rowErrors = validationAttempted ? validation.subjectErrors[row.courseCode] || [] : [];
                const rowComplete = row.resultStatus !== '' && !(validation.subjectErrors[row.courseCode]?.length);
                const allowedStatuses = master?.allowedResultStatuses || [
                  'GRADED',
                  'PRESENT',
                  'ATTENDED',
                  'NOT_ATTENDED',
                  'ABSENT',
                  'WITHDREW',
                  'OTHER_OFFICIAL_STATUS',
                ];
                const showGradeFields = row.resultStatus === 'GRADED' || row.resultStatus === 'ATTENDED';
                const showOfficialCode =
                  row.resultStatus === 'ABSENT' ||
                  row.resultStatus === 'WITHDREW' ||
                  row.resultStatus === 'OTHER_OFFICIAL_STATUS';
                const isHumanValues = row.courseType === 'HUMAN_VALUES';
                const isOptional = row.courseType === 'OPTIONAL';

                return (
                  <div
                    key={row.courseCode}
                    className={`py-5 first:pt-2 last:pb-1 space-y-3 rounded-lg transition-all duration-200 ${
                      rowErrors.length > 0
                        ? 'subject-row-error'
                        : rowComplete
                          ? 'subject-row-ready'
                          : ''
                    }`}
                  >
                    <div className="space-y-3">
                      {/* Course Identity */}
                      <div className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2.5 flex-wrap">
                          <div className="flex items-baseline gap-2.5 flex-wrap">
                            <span className="font-mono text-xs font-semibold text-[var(--color-accent)] tabular-nums">
                              {row.courseCode}
                            </span>
                            <span className="text-xs text-[var(--color-ink-muted)]">
                              {isHumanValues
                                ? 'Status only · Normally PRESENT'
                                : isOptional
                                  ? 'Conditional course'
                                  : 'Core course'}
                            </span>
                          </div>
                          <span
                            className={`text-[11px] font-mono whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                              rowComplete ? 'text-[var(--color-ok)]' : 'text-[var(--color-ink-muted)]'
                            }`}
                          >
                            {rowComplete && <CheckCircle2 className="h-3 w-3 shrink-0" />}
                            <span>{rowComplete ? 'Ready' : 'Needs check'}</span>
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-[var(--color-ink)] leading-snug">
                          {row.courseName}
                        </p>
                        {(row.ocrGrade || row.ocrGradePoint || row.ocrRawCode) && (
                          <p className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums">
                            OCR original: {row.ocrRawCode && row.ocrRawCode !== row.courseCode ? `${row.ocrRawCode} → ` : ''}
                            {row.ocrGrade || '—'} · GP {row.ocrGradePoint || '—'} · {row.ocrConfidence || row.extractionMethod}
                          </p>
                        )}
                        {row.hasFootnoteAsterisk && (
                          <p className="text-xs text-[var(--color-warn)] font-medium leading-relaxed flex items-start gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>{OFFICIAL_LEGEND_NOTES['*']}</span>
                          </p>
                        )}
                        {row.lowConfidenceReason && (
                          <p className="text-xs text-[var(--color-warn)] font-medium leading-relaxed">
                            {row.lowConfidenceReason}
                          </p>
                        )}
                      </div>

                      {/* Interactive Controls */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label
                            htmlFor={`status-${row.courseCode}`}
                            className="block text-xs font-medium text-[var(--color-ink-secondary)] mb-1"
                          >
                            Result status
                          </label>
                          <select
                            id={`status-${row.courseCode}`}
                            value={row.resultStatus}
                            onChange={(e) =>
                              updateSubject(row.courseCode, {
                                resultStatus: e.target.value as ResultStatus | '',
                                explicitlyConfirmed: e.target.value === 'NOT_ATTENDED' ? false : row.explicitlyConfirmed,
                              })
                            }
                            className="w-full min-h-[44px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
                          >
                            <option value="">Select status…</option>
                            {allowedStatuses.map((st) => (
                              <option key={st} value={st}>
                                {RESULT_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </div>

                        {showGradeFields && (
                          <>
                            <div>
                              <label
                                htmlFor={`grade-${row.courseCode}`}
                                className="block text-xs font-medium text-[var(--color-ink-secondary)] mb-1"
                              >
                                Grade
                              </label>
                              <select
                                id={`grade-${row.courseCode}`}
                                value={row.verifiedGrade}
                                onChange={(e) => updateSubject(row.courseCode, { verifiedGrade: e.target.value })}
                                className="w-full min-h-[44px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-sm font-mono text-[var(--color-ink)]"
                              >
                                <option value="">Select…</option>
                                {(master?.allowedGrades || []).map((g) => (
                                  <option key={g} value={g}>
                                    {GRADE_DISPLAY_LABELS[g]}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label
                                htmlFor={`gp-${row.courseCode}`}
                                className="block text-xs font-medium text-[var(--color-ink-secondary)] mb-1"
                              >
                                Grade point (0–10)
                              </label>
                              <input
                                id={`gp-${row.courseCode}`}
                                type="text"
                                inputMode="decimal"
                                placeholder="e.g. 8 or 6.5"
                                value={row.verifiedGradePoint}
                                onChange={(e) => updateSubject(row.courseCode, { verifiedGradePoint: e.target.value })}
                                className="w-full min-h-[44px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-sm font-mono tabular-nums text-[var(--color-ink)]"
                              />
                            </div>
                          </>
                        )}

                        {showOfficialCode && (
                          <div className="sm:col-span-2">
                            <label
                              htmlFor={`code-${row.courseCode}`}
                              className="block text-xs font-medium text-[var(--color-ink-secondary)] mb-1"
                            >
                              Official status code
                            </label>
                            <input
                              id={`code-${row.courseCode}`}
                              type="text"
                              placeholder="e.g. AB, W, MP, RA"
                              value={row.officialStatusCode}
                              onChange={(e) =>
                                updateSubject(row.courseCode, {
                                  officialStatusCode: e.target.value.toUpperCase(),
                                })
                              }
                              className="w-full min-h-[44px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-sm font-mono uppercase text-[var(--color-ink)]"
                            />
                          </div>
                        )}

                        {isHumanValues && (
                          <div id="check-human-values" className="sm:col-span-2 flex items-end scroll-mt-[136px]">
                            <SpringCheckbox
                              checked={humanValuesConfirmed}
                              onChange={setHumanValuesConfirmed}
                              className={validationAttempted && !humanValuesConfirmed ? 'rounded-xl px-2.5 bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)] w-full' : ''}
                            >
                              <span className="text-xs">
                                I verified my Human Values status ({row.resultStatus || 'unselected'}).
                              </span>
                            </SpringCheckbox>
                          </div>
                        )}

                        {isOptional && row.resultStatus === 'NOT_ATTENDED' && (
                          <div id="check-optional-not-attended" className="sm:col-span-2 flex items-end scroll-mt-[136px]">
                            <SpringCheckbox
                              checked={row.explicitlyConfirmed}
                              onChange={(checked) =>
                                updateSubject(row.courseCode, { explicitlyConfirmed: checked })
                              }
                              className={validationAttempted && !row.explicitlyConfirmed ? 'rounded-xl px-2.5 bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)] w-full' : ''}
                            >
                              <span className="text-xs">
                                Modern Data to AI Ecosystem is not listed on my marksheet.
                              </span>
                            </SpringCheckbox>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Inline conditional quick helper for Modern Data when not detected */}
                    {isOptional && !row.detectedInDoc && row.resultStatus === '' && (
                      <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                          {extractedMeta?.otherTenCoursesFoundReliably
                            ? 'All other 10 courses were found without Modern Data. Confirm explicitly if it is not listed on your marksheet.'
                            : 'Missing OCR is never treated as non-attendance. Choose whether you attended Modern Data or confirm it is not listed.'}
                        </p>
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => updateSubject(row.courseCode, { resultStatus: 'ATTENDED' })}
                            className="px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] hover:bg-[var(--color-surface-subtle)] rounded-md cursor-pointer"
                          >
                            Attended (enter grade)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSubject(row.courseCode, {
                                resultStatus: 'NOT_ATTENDED',
                                explicitlyConfirmed: true,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] bg-[var(--color-accent-soft)] border border-[var(--color-accent-border)] hover:opacity-90 rounded-md cursor-pointer"
                          >
                            Not listed on my marksheet
                          </button>
                        </div>
                      </div>
                    )}

                    {rowErrors.length > 0 && (
                      <div className="space-y-0.5">
                        {rowErrors.map((err, i) => (
                          <p key={i} className="text-xs font-medium text-[var(--color-bad)]">
                            {err}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Add Additional Subject Row (for any semester / elective / arrear) */}
            <div className="pt-4 border-t border-[var(--color-line)] flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="space-y-1 sm:w-40">
                <label className="block text-[11px] font-medium text-[var(--color-ink-muted)]">Add course code</label>
                <input
                  type="text"
                  placeholder="e.g. 25DC41"
                  value={customCourseCode}
                  onChange={(e) => setCustomCourseCode(e.target.value)}
                  className="w-full min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs font-mono uppercase text-[var(--color-ink)]"
                />
              </div>
              <div className="space-y-1 flex-1">
                <label className="block text-[11px] font-medium text-[var(--color-ink-muted)]">Course title (optional)</label>
                <input
                  type="text"
                  placeholder="Official course name from your marksheet"
                  value={customCourseName}
                  onChange={(e) => setCustomCourseName(e.target.value)}
                  className="w-full min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
                />
              </div>
              <button
                type="button"
                disabled={!/^[A-Za-z0-9]{2,24}$/.test(customCourseCode.trim())}
                onClick={handleAddCustomSubject}
                className="btn-motion inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 text-xs font-semibold text-[var(--color-accent)] bg-[var(--color-surface-elevated)] border border-[var(--color-accent-border)] hover:bg-[var(--color-accent-soft)] disabled:opacity-50 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add subject</span>
              </button>
            </div>

            {/* Unmatched Courses Preserved for Review */}
            {extractedMeta && extractedMeta.unmatchedCourses.length > 0 && (
              <div className="pt-5 border-t border-[var(--color-line)] space-y-3">
                <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                  Detected courses not in the configured list ({extractedMeta.unmatchedCourses.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--color-line)] text-[var(--color-ink-muted)]">
                        <th className="py-2 pr-4 font-medium">Raw Code</th>
                        <th className="py-2 pr-4 font-medium">Name Fragment</th>
                        <th className="py-2 pr-4 font-medium">Raw Grade</th>
                        <th className="py-2 pr-4 font-medium">Raw GP</th>
                        <th className="py-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line)] font-mono">
                      {extractedMeta.unmatchedCourses.map((u, idx) => {
                        const norm = (u.normalizedCourseCode || u.rawCourseCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
                        const alreadyAdded = subjects.some((s) => s.courseCode === norm);
                        return (
                          <tr key={idx}>
                            <td className="py-2 pr-4 text-[var(--color-ink)]">{u.rawCourseCode}</td>
                            <td className="py-2 pr-4 font-sans text-[var(--color-ink-secondary)]">{u.rawCourseName || '—'}</td>
                            <td className="py-2 pr-4 text-[var(--color-ink)]">{u.rawGrade || '—'}</td>
                            <td className="py-2 pr-4 tabular-nums text-[var(--color-ink)]">{u.rawGradePoint || '—'}</td>
                            <td className="py-2 text-right font-sans">
                              <button
                                type="button"
                                disabled={alreadyAdded}
                                onClick={() => handleIncludeUnmatched(u)}
                                className="px-2.5 py-1 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded disabled:opacity-40 whitespace-nowrap cursor-pointer"
                              >
                                {alreadyAdded ? 'Added' : 'Include'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Step 4: Academic Performance */}
          <section id="step-4" className="scroll-mt-[132px] luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
            <h2 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
              04. Semester GPA &amp; CGPA
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-1.5">
                <label htmlFor="sem-gpa" className="block text-sm font-medium text-[var(--color-ink)]">
                  Semester {selectedSemester} GPA
                </label>
                <input
                  id="sem-gpa"
                  type="text"
                  inputMode="text"
                  placeholder="0.00–10.00 or NA / NR / PENDING"
                  value={semesterIiiGpa}
                  onChange={(e) => {
                    setSemesterIiiGpa(e.target.value);
                    setGpaReviewedForFeedback(false);
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3.5 text-base font-mono tabular-nums text-[var(--color-ink)]"
                />
                <p className="text-xs text-[var(--color-ink-muted)]">
                  Enter 0.00–10.00, or type NA, NR, or PENDING if previous revaluation results are not announced yet.
                </p>
                {(validationAttempted || semesterIiiGpa.trim() !== '') && !gpaCheck.valid && (
                  <p className="text-xs font-medium text-[var(--color-bad)]">{gpaCheck.error}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="manual-cgpa" className="block text-sm font-medium text-[var(--color-ink)]">
                  CGPA up to Semester {selectedSemester}
                </label>
                <input
                  id="manual-cgpa"
                  type="text"
                  inputMode="text"
                  placeholder="0.00–10.00 or NA / NR / PENDING"
                  value={cgpaUpToSemesterIii}
                  onChange={(e) => setCgpaUpToSemesterIii(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3.5 text-base font-mono tabular-nums text-[var(--color-ink)]"
                />
                <p className="text-xs text-[var(--color-ink-muted)]">
                  Enter 0.00–10.00 from official records, or type NA, NR, or PENDING if awaiting revaluation. Never auto-calculated.
                </p>
                {(validationAttempted || cgpaUpToSemesterIii.trim() !== '') && !cgpaCheck.valid && (
                  <p className="text-xs font-medium text-[var(--color-bad)]">{cgpaCheck.error}</p>
                )}
              </div>
            </div>

            <SpringCheckbox
              checked={gpaReviewedForFeedback}
              onChange={setGpaReviewedForFeedback}
              disabled={!gpaCheck.valid}
              className="pt-2 border-t border-[var(--color-line)]"
            >
              I have reviewed my Semester {selectedSemester} GPA and subject grades above (shows personalized feedback card).
            </SpringCheckbox>
          </section>

          {feedbackEvaluation && (
            <div className="animate-view-in">
              <GpaFeedbackCard feedback={feedbackEvaluation} />
            </div>
          )}

          {/* Step 5: Final Confirmation & Submit */}
          <section id="step-5" className="scroll-mt-[132px] luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <h2 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
                05. Confirm &amp; submit
              </h2>
              <span className="text-[11px] font-mono text-[var(--color-ink-muted)]">
                {activeConsentVersion}
              </span>
            </div>

            <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-4 space-y-3">
              <button
                type="button"
                onClick={() => setShowNoticeDetails((v) => !v)}
                className="w-full flex items-center justify-between text-left text-sm font-medium text-[var(--color-ink)] cursor-pointer min-h-[32px]"
              >
                <span>How your class data is kept</span>
                {showNoticeDetails ? <ChevronUp className="h-4 w-4 text-[var(--color-accent)]" /> : <ChevronDown className="h-4 w-4 text-[var(--color-ink-muted)]" />}
              </button>

              <AnimatePresence initial={false}>
                {showNoticeDetails && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.24, ease: LUXURY_EASE }}
                    className="overflow-hidden"
                  >
                    <div className="space-y-3 pt-3 border-t border-[var(--color-line)] text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                      {DRAFT_NOTICE_SECTIONS.map((sec) => (
                        <div key={sec.title} className="space-y-0.5">
                          <p className="font-semibold text-[var(--color-ink)]">{sec.title}</p>
                          <p>{sec.body}</p>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div id="check-final-consent" className="space-y-2 scroll-mt-[136px]">
              <SpringCheckbox
                checked={finalChecklistConfirmed}
                onChange={setFinalChecklistConfirmed}
                className={validationAttempted && !finalChecklistConfirmed ? 'rounded-xl px-2.5 bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)]' : ''}
              >
                I checked my name, register number, subjects, Semester {selectedSemester} GPA, and CGPA.
              </SpringCheckbox>

              <SpringCheckbox
                checked={consentAccepted}
                onChange={setConsentAccepted}
                className={validationAttempted && !consentAccepted ? 'rounded-xl px-2.5 bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)]' : ''}
              >
                I agree to save this verified Semester {selectedSemester} entry for our class tracker.
              </SpringCheckbox>
            </div>

            {(() => {
              const missingPrechecks: Array<{ stepId: string; label: string }> = [];
              if (!identityConfirmed) {
                missingPrechecks.push({ stepId: 'check-identity', label: '01. Confirm your identity checkbox is unchecked' });
              }
              if (subjects.some((s) => s.courseType === 'HUMAN_VALUES') && !humanValuesConfirmed) {
                missingPrechecks.push({ stepId: 'check-human-values', label: '03. Human Values verification checkbox is unchecked' });
              }
              if (subjects.some((s) => s.courseType === 'OPTIONAL' && s.resultStatus === 'NOT_ATTENDED' && !s.explicitlyConfirmed)) {
                missingPrechecks.push({ stepId: 'check-optional-not-attended', label: '03. Optional course Not Attended checkbox is unchecked' });
              }
              const errSubjCount = Object.keys(validation.subjectErrors).length;
              if (errSubjCount > 0) {
                missingPrechecks.push({ stepId: 'step-3', label: `03. ${errSubjCount} subject row(s) still need grades or status` });
              }
              if (!gpaCheck.valid || !cgpaCheck.valid) {
                missingPrechecks.push({ stepId: 'step-4', label: '04. Enter valid Semester GPA and CGPA' });
              }
              if (missingPrechecks.length === 0) return null;
              return (
                <div className="rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] p-4 space-y-2.5">
                  <p className="text-xs font-semibold text-[var(--color-warn)] flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Complete {missingPrechecks.length} earlier item(s) before submitting:</span>
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {missingPrechecks.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() =>
                          document.getElementById(item.stepId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                        }
                        className="text-left text-xs text-[var(--color-ink)] hover:text-[var(--color-accent)] underline underline-offset-2 cursor-pointer py-0.5"
                      >
                        {item.label} →
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {submitState === 'pending_retry' && (
              <div
                role="alert"
                className="animate-error-shake rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="text-sm text-[var(--color-warn)] space-y-0.5">
                  <p className="font-semibold">Save not confirmed yet — retry safely</p>
                  <p className="text-xs text-[var(--color-ink-secondary)]">
                    {submitErrorMsg} Your attempt ID stays locked so retrying will not duplicate your entry.
                  </p>
                  <p className="font-mono text-xs break-all">ID: {activeSubmissionId}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSubmit()}
                  className="btn-motion btn-gold inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm rounded-xl whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>Retry safely</span>
                </button>
              </div>
            )}

            {submitState === 'error' && submitErrorMsg && (
              <div
                role="alert"
                className="animate-error-shake rounded-xl border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="text-sm text-[var(--color-bad)] space-y-1">
                  <p className="font-semibold">{submitErrorMsg}</p>
                  {submitErrorCode === 'VALIDATION_FAILED' && validation.errors.length > 0 && (
                    <ul className="list-disc list-inside text-xs space-y-0.5 text-[var(--color-ink-secondary)]">
                      {validation.errors.slice(0, 6).map((e, i) => (
                        <li key={i}>{e.message}</li>
                      ))}
                      {validation.errors.length > 6 && (
                        <li>And {validation.errors.length - 6} more field(s) above.</li>
                      )}
                    </ul>
                  )}
                </div>
                {submitErrorCode === 'STALE_BASE_SUBMISSION' && (
                  <button
                    type="button"
                    onClick={() => {
                      void onRefreshSnapshot().then(() => {
                        setActiveSubmissionId(generateUuid());
                        setSubmitState('idle');
                        setSubmitErrorMsg(null);
                      });
                    }}
                    className="btn-motion inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[var(--color-bad)] border border-[var(--color-bad-border)] bg-[var(--color-surface-elevated)] rounded-xl whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Reload latest record</span>
                  </button>
                )}
              </div>
            )}

            <div aria-live="polite" className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-[var(--color-line)]">
              <p className="text-xs font-mono text-[var(--color-ink-muted)] truncate">
                Attempt ID: {activeSubmissionId.slice(0, 18)}…
              </p>
              <SpringButton
                type="button"
                disabled={editingClosed || submitState === 'submitting' || submitState === 'saved_morph'}
                onClick={() => void handleSubmit()}
                className="btn-gold inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer min-h-[46px] disabled:opacity-60"
              >
                {submitState === 'submitting' && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitState === 'saved_morph' && <CheckCircle2 className="h-4 w-4" />}
                <span>
                  {submitState === 'saved_morph'
                    ? 'Saved ✓'
                    : submitState === 'submitting'
                      ? 'Saving entry…'
                      : editingClosed
                        ? 'Paused'
                        : activeSemesterSnapshot
                          ? `Submit Sem ${selectedSemester} rev ${activeSemesterSnapshot.history.revisionNo + 1}`
                          : `Submit Sem ${selectedSemester} result`}
                </span>
              </SpringButton>
            </div>
          </section>
        </div>
      </div>
      </motion.div>
      </AnimatePresence>

      {/* Sticky Bottom Mobile Submit Bar */}
      <motion.div
        initial={{ y: 24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={LUXURY_SPRING}
        className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-line)] bg-[#050E0B]/92 backdrop-blur-xl px-4 pt-3 pb-safe"
      >
        <div className="mx-auto max-w-2xl flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-[var(--color-ink-muted)] tabular-nums">
              Sem {selectedSemester}
            </p>
            <p className="text-sm font-mono font-semibold tabular-nums text-[var(--color-ink)]">
              {readySubjectsCount}/{subjects.length} ready
            </p>
          </div>
          <SpringButton
            type="button"
            disabled={editingClosed || submitState === 'submitting' || submitState === 'saved_morph'}
            onClick={() => void handleSubmit()}
            className="btn-gold inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer min-h-[46px] disabled:opacity-60"
          >
            {submitState === 'submitting' && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitState === 'saved_morph' && <CheckCircle2 className="h-4 w-4" />}
            <span>
              {submitState === 'saved_morph'
                ? 'Saved ✓'
                : submitState === 'submitting'
                  ? 'Saving…'
                  : editingClosed
                    ? 'Paused'
                    : activeSemesterSnapshot
                      ? `Submit rev ${activeSemesterSnapshot.history.revisionNo + 1}`
                      : `Submit Sem ${selectedSemester}`}
            </span>
          </SpringButton>
        </div>
      </motion.div>
    </div>
  );
}
