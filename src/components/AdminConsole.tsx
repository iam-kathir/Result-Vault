import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { User } from 'firebase/auth';
import { deleteDoc, doc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import {
  APPROVED_GRADES,
  BOOTSTRAP_ADMIN_EMAIL,
  OFFICIAL_NON_GRADE_STATUS_ALLOWLIST,
  REQUIRED_STUDENT_EMAIL_DOMAIN,
  RESULT_STATUS_LABELS,
  SEMESTER_OPTIONS,
} from '../data/specConstants';
import { db } from '../lib/firebase';
import {
  EXCLUDED_ROLL_NUMBER,
  EXCLUDED_SERIAL_NO,
  OFFICIAL_BATCH_2025_ROSTER,
  OFFICIAL_BATCH_LABEL,
  downloadOfficialRosterCsv,
} from '../data/officialBatchRoster';
import {
  exportAllRevisionsCsv,
  exportFinalResultsCsv,
  exportFullWorkbookXlsx,
} from '../lib/exportService';
import {
  AdminDashboardBundle,
  bootstrapCoreConfigAndSubjects,
  buildDerivedRowsForSemester,
  bulkImportRosterCsv,
  cleanupSyntheticSampleCohort,
  createAdminCorrectionRevision,
  deleteRosterEntry,
  deleteSubjectMasterEntry,
  fetchAdminDashboardData,
  importOfficialBatch2025Roster,
  openEverythingForCollection,
  seedSyntheticSampleCohort,
  updateConfigSetting,
  updateSubjectCredits,
  upsertAdminAllowlistEntry,
  upsertRosterEntry,
  upsertSubjectMasterEntry,
} from '../lib/firestoreService';
import {
  createAndSyncNewSpreadsheet,
  extractSpreadsheetId,
  SheetsSyncResult,
  syncDatasetToExistingSpreadsheet,
} from '../lib/googleSheetsSync';
import {
  evaluateLaunchGates,
  formatUtcInTimezone,
  parseAcademicDecimal,
} from '../lib/validation';
import {
  AdminRole,
  DerivedFinalResultRow,
  RosterRecord,
  SemesterCode,
  SubjectMasterRecord,
} from '../types/domain';
import { AnimatedSwitch, LUXURY_EASE, LUXURY_SPRING, SlidingTabs, StaggerGroup, StaggerItem } from './MotionPrimitives';

type AdminTab = 'results' | 'roster' | 'config' | 'audit';
type ResultFilter = 'all' | 'submitted' | 'not_submitted' | 'flagged' | 'u_grade';

interface Props {
  user: User;
  role: AdminRole;
  onConfigUpdated: () => Promise<void>;
}

export function AdminConsole({ user, role, onConfigUpdated }: Props) {
  const [tab, setTab] = useState<AdminTab>('results');
  const [data, setData] = useState<AdminDashboardBundle | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Synthetic test data is EXCLUDED by default from production counts, tables, and exports
  const [includeSynthetic, setIncludeSynthetic] = useState<boolean>(false);
  const [showCleanupModal, setShowCleanupModal] = useState<boolean>(false);
  const [showOfficialImportModal, setShowOfficialImportModal] = useState<boolean>(false);
  const [rosterToDelete, setRosterToDelete] = useState<RosterRecord | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Google Sheets sync state
  const [showSheetsSyncModal, setShowSheetsSyncModal] = useState<boolean>(false);
  const [lastSheetsSync, setLastSheetsSync] = useState<SheetsSyncResult | null>(null);
  const [newSheetTitle, setNewSheetTitle] = useState<string>('Academic Provisional Results');

  // Filters
  const [semesterFilter, setSemesterFilter] = useState<SemesterCode | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [selectedRowRef, setSelectedRowRef] = useState<{ reg: string; semester?: SemesterCode } | null>(null);
  const [inspectedSubmissionId, setInspectedSubmissionId] = useState<string | null>(null);

  // Correction modal state inside drawer
  const [corrFieldKey, setCorrFieldKey] = useState<string>('SEMESTER_III_GPA');
  const [corrValue, setCorrValue] = useState<string>('');
  const [corrReason, setCorrReason] = useState<string>('');

  // Roster form
  const [newReg, setNewReg] = useState<string>('');
  const [newName, setNewName] = useState<string>('');
  const [newEmail, setNewEmail] = useState<string>('');
  const [newException, setNewException] = useState<boolean>(false);
  const [newExceptionReason, setNewExceptionReason] = useState<string>('');
  const [bulkCsvText, setBulkCsvText] = useState<string>('');
  const [bulkWarnings, setBulkWarnings] = useState<string[]>([]);

  // Admin allowlist form
  const [newAdminUid, setNewAdminUid] = useState<string>('');
  const [newAdminEmail, setNewAdminEmail] = useState<string>('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('READ_ONLY_ADMIN');

  // Config drafts
  const [deadlineDraft, setDeadlineDraft] = useState<string>('');
  const [consentDraft, setConsentDraft] = useState<string>('');
  const [sheetIdDraft, setSheetIdDraft] = useState<string>('');
  const [creditsDrafts, setCreditsDrafts] = useState<Record<string, string>>({});

  // Subject master add/edit form
  const [newSubjCode, setNewSubjCode] = useState<string>('');
  const [newSubjName, setNewSubjName] = useState<string>('');
  const [newSubjType, setNewSubjType] = useState<SubjectMasterRecord['courseType']>('REGULAR');
  const [newSubjSemester, setNewSubjSemester] = useState<SemesterCode | 'ALL'>('ALL');
  const [newSubjCredits, setNewSubjCredits] = useState<string>('');

  const isSuperAdmin = role === 'SUPER_ADMIN';
  const canCorrect = role === 'SUPER_ADMIN' || role === 'RESULT_ADMIN';

  const notify = (kind: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ kind, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 6000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const bundle = await fetchAdminDashboardData();
      setData(bundle);
      const dl = bundle.configs.find((c) => c.key === 'EDIT_DEADLINE_UTC');
      setDeadlineDraft(dl?.value || '');
      const cv = bundle.configs.find((c) => c.key === 'ACTIVE_CONSENT_VERSION');
      setConsentDraft(cv?.value || '');
      const sh = bundle.configs.find((c) => c.key === 'GOOGLE_SHEETS_SPREADSHEET_ID');
      setSheetIdDraft(sh?.value || '');
      const cDrafts: Record<string, string> = {};
      bundle.subjectMaster.forEach((s) => {
        cDrafts[s.courseCode] = s.officialCredits || '';
      });
      setCreditsDrafts(cDrafts);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Unable to load admin data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const configMap = useMemo(() => new Map((data?.configs || []).map((c) => [c.key, c])), [data?.configs]);
  const gates = useMemo(() => evaluateLaunchGates(data?.configs || []), [data?.configs]);
  const displayTz = gates.displayTimezone;
  const configuredSheetId = extractSpreadsheetId(sheetIdDraft || configMap.get('GOOGLE_SHEETS_SPREADSHEET_ID')?.value || '');

  const syntheticCounts = useMemo(() => {
    if (!data) return { roster: 0, history: 0 };
    return {
      roster: data.roster.filter((r) => r.isSyntheticSample).length,
      history: data.history.filter((h) => h.isSyntheticSample).length,
    };
  }, [data]);
  const hasSyntheticData = syntheticCounts.roster > 0 || syntheticCounts.history > 0;

  const scopedDerivedRows = useMemo(() => {
    if (!data) return [];
    return buildDerivedRowsForSemester(data, semesterFilter);
  }, [data, semesterFilter]);

  const visibleDerivedRows = useMemo(() => {
    return includeSynthetic
      ? scopedDerivedRows
      : scopedDerivedRows.filter((r) => !r.roster.isSyntheticSample);
  }, [scopedDerivedRows, includeSynthetic]);

  const visibleRoster = useMemo(() => {
    if (!data) return [];
    return includeSynthetic
      ? data.roster
      : data.roster.filter((r) => !r.isSyntheticSample);
  }, [data, includeSynthetic]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleDerivedRows.filter((row) => {
      if (filter === 'submitted' && row.submissionStateLabel !== 'SUBMITTED') return false;
      if (filter === 'not_submitted' && row.submissionStateLabel !== 'NOT_SUBMITTED') return false;
      if (
        filter === 'flagged' &&
        !row.hasCorrectedFields &&
        !row.hasLowConfidenceFields &&
        !row.hasUnmatchedCourses
      )
        return false;
      if (filter === 'u_grade' && !row.hasUGrade) return false;

      if (!q) return true;
      return (
        row.roster.registerNumberText.toLowerCase().includes(q) ||
        row.roster.officialName.toLowerCase().includes(q) ||
        row.roster.collegeEmailLowercase.toLowerCase().includes(q) ||
        (row.semester || '').toLowerCase().includes(q) ||
        row.subjects.some(
          (s) =>
            s.courseCode.toLowerCase().includes(q) ||
            s.verifiedGrade.toLowerCase().includes(q) ||
            s.resultStatus.toLowerCase().includes(q)
        )
      );
    });
  }, [visibleDerivedRows, filter, searchQuery]);

  const selectedRow: DerivedFinalResultRow | null = useMemo(() => {
    if (!selectedRowRef) return null;
    return (
      scopedDerivedRows.find(
        (r) =>
          r.roster.registerNumberText === selectedRowRef.reg &&
          (r.semester || undefined) === selectedRowRef.semester
      ) ||
      data?.derivedRows.find(
        (r) =>
          r.roster.registerNumberText === selectedRowRef.reg &&
          (r.semester || undefined) === selectedRowRef.semester
      ) ||
      null
    );
  }, [data, scopedDerivedRows, selectedRowRef]);

  const activeInspectedSubmissionId = inspectedSubmissionId || selectedRow?.latest?.submissionId || null;

  const inspectedSubjects = useMemo(() => {
    if (!data || !activeInspectedSubmissionId) return [];
    return data.results.filter((r) => r.submissionId === activeInspectedSubmissionId);
  }, [data, activeInspectedSubmissionId]);

  const inspectedSummary = useMemo(() => {
    if (!data || !activeInspectedSubmissionId) return null;
    return data.summaries.find((s) => s.submissionId === activeInspectedSubmissionId) || null;
  }, [data, activeInspectedSubmissionId]);

  const inspectedHistoryEntry = useMemo(() => {
    if (!data || !activeInspectedSubmissionId) return null;
    return data.history.find((h) => h.submissionId === activeInspectedSubmissionId) || null;
  }, [data, activeInspectedSubmissionId]);

  const realCohortCount = useMemo(() => {
    return (data?.roster || []).filter((r) => r.active && !r.isSyntheticSample).length;
  }, [data?.roster]);

  const hasExcludedRoll14 = useMemo(() => {
    return (data?.roster || []).some((r) => r.registerNumberText === EXCLUDED_ROLL_NUMBER);
  }, [data?.roster]);

  const stats = useMemo(() => {
    const activeRoster = visibleRoster.filter((r) => r.active);
    const submitted = visibleDerivedRows.filter(
      (r) => r.roster.active && r.submissionStateLabel === 'SUBMITTED'
    ).length;
    const notSubmitted = visibleDerivedRows.filter(
      (r) => r.roster.active && r.submissionStateLabel === 'NOT_SUBMITTED'
    ).length;
    const flagged = visibleDerivedRows.filter(
      (r) => r.hasCorrectedFields || r.hasLowConfidenceFields || r.hasUnmatchedCourses
    ).length;
    return { expected: activeRoster.length, submitted, notSubmitted, flagged };
  }, [visibleRoster, visibleDerivedRows]);

  const handleInitDefaults = async () => {
    setBusyAction('init');
    try {
      await bootstrapCoreConfigAndSubjects(user.uid);
      notify('ok', 'Initialized default-closed configuration keys and starter subjects.');
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Initialization failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedSamples = async () => {
    setBusyAction('seed');
    try {
      await seedSyntheticSampleCohort(user.uid);
      setIncludeSynthetic(true);
      notify('ok', 'Added 5 synthetic test roster rows (tagged isSyntheticSample: true). Excluded from production exports by default.');
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not load synthetic sample cohort.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmCleanupSynthetic = async () => {
    setBusyAction('cleanup_synthetic');
    try {
      const removedCount = await cleanupSyntheticSampleCohort();
      setShowCleanupModal(false);
      setIncludeSynthetic(false);
      setSelectedRowRef(null);
      notify('ok', `Removed ${removedCount} synthetic test document(s). Production records were untouched.`);
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Synthetic test cleanup failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('add_roster');
    try {
      await upsertRosterEntry(
        {
          registerNumberText: newReg,
          officialName: newName,
          collegeEmailLowercase: newEmail,
          active: true,
          registerFormatException: newException,
          exceptionReason: newExceptionReason,
        },
        user.uid
      );
      setNewReg('');
      setNewName('');
      setNewEmail('');
      setNewException(false);
      setNewExceptionReason('');
      notify('ok', 'Saved roster entry as plain-text register number (existing Google links preserved).');
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save roster row.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBulkImport = async () => {
    setBusyAction('bulk');
    setBulkWarnings([]);
    try {
      const summary = await bulkImportRosterCsv(bulkCsvText, user.uid);
      setBulkWarnings(summary.warnings);
      if (summary.created > 0 || summary.updated > 0) {
        setBulkCsvText('');
      }
      notify(
        'ok',
        `CSV import complete: ${summary.created} created, ${summary.updated} updated (links preserved), ${summary.skipped} skipped.`
      );
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmOfficialImport = async () => {
    setBusyAction('official_import');
    try {
      const summary = await importOfficialBatch2025Roster(user.uid);
      setShowOfficialImportModal(false);
      const parts = [
        `${summary.created} created`,
        `${summary.updated} updated`,
      ];
      if (summary.linksPreserved > 0) {
        parts.push(`${summary.linksPreserved} Google link(s) preserved`);
      }
      if (summary.syntheticCleared > 0) {
        parts.push(`${summary.syntheticCleared} synthetic roster flag(s) cleared`);
      }
      if (summary.excludedRollPresent) {
        parts.push(`note: excluded roll ${EXCLUDED_SERIAL_NO} (${EXCLUDED_ROLL_NUMBER}) still exists in roster`);
      }
      notify(
        'ok',
        `Official ${summary.total}-student roster imported: ${parts.join(', ')}. Live submissions remain open.`
      );
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Official roster import failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenEverything = async () => {
    setBusyAction('open_all');
    try {
      const summary = await openEverythingForCollection(user.uid);
      const subjectTotal = summary.subjectsAdded + summary.subjectsEnabled;
      const details = [
        `Sem ${summary.activeSemester} active`,
        summary.configsUpdated > 0 ? `${summary.configsUpdated} setting(s) opened` : 'all settings open',
        subjectTotal > 0 ? `${subjectTotal} subject(s) enabled` : 'all subjects enabled',
        `${summary.roster.total}/59 roster ready`,
      ];
      if (summary.roster.linksPreserved > 0) {
        details.push(`${summary.roster.linksPreserved} Google link(s) preserved`);
      }
      notify('ok', `Ready for mark collection: ${details.join(' · ')}.`);
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not open all collection settings.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDeleteRoster = async () => {
    if (!rosterToDelete) return;
    const target = rosterToDelete;
    setBusyAction(`delete_roster:${target.registerNumberText}`);
    try {
      await deleteRosterEntry(target.registerNumberText);
      if (target.googleSub) {
        try {
          await deleteDoc(doc(db, 'roster_uid_locks', target.googleSub));
        } catch (lockErr) {
          console.warn('Could not remove UID lock doc for deleted roster row:', lockErr);
        }
      }
      setRosterToDelete(null);
      notify('ok', `Removed ${target.registerNumberText} from roster.`);
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : `Failed to remove ${target.registerNumberText} from roster.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow) return;
    let normalizedValue = corrValue.trim();
    if (
      corrFieldKey === 'SEMESTER_III_GPA' ||
      corrFieldKey === 'CGPA_UP_TO_SEMESTER_III' ||
      corrFieldKey.endsWith('.GRADE_POINT')
    ) {
      const check = parseAcademicDecimal(normalizedValue);
      if (!check.valid) {
        notify('err', check.error || 'Enter a valid decimal 0.00–10.00.');
        return;
      }
    }
    if (corrFieldKey.endsWith('.GRADE')) {
      normalizedValue = normalizedValue.toUpperCase();
      if (!(APPROVED_GRADES as string[]).includes(normalizedValue)) {
        notify('err', `Grade must be one of: ${APPROVED_GRADES.join(', ')}`);
        return;
      }
    }
    if (corrFieldKey.endsWith('.STATUS')) {
      normalizedValue = normalizedValue.toUpperCase();
      const validResultStatuses = Object.keys(RESULT_STATUS_LABELS);
      const validAllowlist = OFFICIAL_NON_GRADE_STATUS_ALLOWLIST as readonly string[];
      if (!validResultStatuses.includes(normalizedValue) && !validAllowlist.includes(normalizedValue)) {
        notify(
          'err',
          `Status must be one of: ${[...validResultStatuses, ...validAllowlist].join(', ')}`
        );
        return;
      }
    }

    setBusyAction('correction');
    try {
      const receipt = await createAdminCorrectionRevision({
        row: selectedRow,
        fieldKey: corrFieldKey,
        correctedValue: normalizedValue,
        reason: corrReason,
        adminUser: user,
      });
      setCorrValue('');
      setCorrReason('');
      setInspectedSubmissionId(receipt.submissionId);
      const isNonGradeStatus =
        corrFieldKey.endsWith('.STATUS') &&
        ['ABSENT', 'PRESENT', 'NOT_ATTENDED', 'WITHDREW', 'OTHER_OFFICIAL_STATUS', ...(OFFICIAL_NON_GRADE_STATUS_ALLOWLIST as readonly string[])].includes(
          normalizedValue
        );
      notify(
        'ok',
        isNonGradeStatus
          ? `Committed audited correction revision ${receipt.revisionNo}. Review grade/grade point separately if incompatible with ${normalizedValue}.`
          : `Committed audited correction revision ${receipt.revisionNo}. Prior snapshot remains intact.`
      );
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Correction failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleConfigBool = async (key: string, currentVal: string, desc: string) => {
    setBusyAction(key);
    try {
      await updateConfigSetting(key, currentVal === 'TRUE' ? 'FALSE' : 'TRUE', desc, user.uid);
      notify('ok', `Updated ${key}.`);
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Config update failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDeadline = async () => {
    setBusyAction('deadline');
    try {
      await updateConfigSetting(
        'EDIT_DEADLINE_UTC',
        deadlineDraft.trim(),
        'Optional deadline (ISO UTC). Leave blank to keep submissions open indefinitely.',
        user.uid,
        true
      );
      notify(
        'ok',
        deadlineDraft.trim()
          ? 'Updated optional edit deadline.'
          : 'Cleared edit deadline — submissions remain open indefinitely.'
      );
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Invalid UTC deadline timestamp.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveTextConfig = async (key: string, value: string, description: string) => {
    setBusyAction(key);
    try {
      await updateConfigSetting(key, value.trim(), description, user.uid);
      notify('ok', `Saved ${key}.`);
      await loadData();
      await onConfigUpdated();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : `Failed to update ${key}.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('add_admin');
    try {
      await upsertAdminAllowlistEntry(
        {
          googleSub: newAdminUid,
          emailLowercase: newAdminEmail,
          role: newAdminRole,
          active: true,
          permissionScope: newAdminRole,
        },
        user.uid
      );
      setNewAdminUid('');
      setNewAdminEmail('');
      notify('ok', 'Updated Admin Allowlist.');
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not add admin.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('add_subject');
    try {
      await upsertSubjectMasterEntry(
        {
          courseCode: newSubjCode,
          officialCourseName: newSubjName,
          courseType: newSubjType,
          semester: newSubjSemester,
          officialCredits: newSubjCredits,
          activeForCollection: true,
        },
        user.uid
      );
      const savedCode = newSubjCode.trim().toUpperCase();
      setNewSubjCode('');
      setNewSubjName('');
      setNewSubjCredits('');
      notify('ok', `Saved subject ${savedCode} to the master catalog.`);
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not save subject.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmSyncToSheets = async () => {
    if (!data) return;
    const rawTarget = (sheetIdDraft || configMap.get('GOOGLE_SHEETS_SPREADSHEET_ID')?.value || '').trim();
    const targetId = extractSpreadsheetId(rawTarget);
    if (!targetId) {
      setShowSheetsSyncModal(false);
      setTab('config');
      notify('err', 'Enter a valid Google Spreadsheet ID or URL in Config & Subjects first, or create a new spreadsheet.');
      return;
    }

    setBusyAction('sheets_sync');
    try {
      const result = await syncDatasetToExistingSpreadsheet({
        spreadsheetId: targetId,
        dataset: data,
        includeSynthetic,
      });
      setLastSheetsSync(result);
      setShowSheetsSyncModal(false);
      notify(
        'ok',
        `Synced 5 tabs to Google Sheets "${result.title}" (${result.includeSynthetic ? 'including synthetic test rows' : 'production records only'}).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Google Sheets sync failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateAndSyncSheet = async () => {
    if (!data) return;
    setBusyAction('sheets_create');
    try {
      const result = await createAndSyncNewSpreadsheet({
        title: newSheetTitle,
        dataset: data,
        includeSynthetic,
      });
      setLastSheetsSync(result);
      setSheetIdDraft(result.spreadsheetId);
      if (isSuperAdmin) {
        await updateConfigSetting(
          'GOOGLE_SHEETS_SPREADSHEET_ID',
          result.spreadsheetId,
          'Optional destination Google Spreadsheet ID for direct admin synchronization.',
          user.uid
        );
        await onConfigUpdated();
      }
      notify('ok', `Created and synced Google Sheet "${result.title}".`);
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not create Google Sheet.');
    } finally {
      setBusyAction(null);
    }
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'results', label: 'Final Results', icon: <FileSpreadsheet className="h-4 w-4" /> },
    { id: 'roster', label: 'Roster Manager', icon: <Users className="h-4 w-4" /> },
    { id: 'config', label: 'Config & Subjects', icon: <Settings2 className="h-4 w-4" /> },
    { id: 'audit', label: 'Corrections & Admins', icon: <History className="h-4 w-4" /> },
  ];

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
      {/* Sidebar Navigation */}
      <aside className="lg:w-64 shrink-0 space-y-4">
        <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3 space-y-1">
          <p className="px-3 pt-1 pb-2 text-xs font-mono text-[var(--color-ink-muted)]">
            Role · {role}
          </p>
          <div className="flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`btn-motion flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                      : 'text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Class Status Quick Card */}
        <div className="luxury-card rounded-2xl p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--color-accent)]">
              Class status
            </h2>
            <span
              className={`text-[11px] font-mono font-semibold ${
                gates.productionOpenForStudent ? 'text-[var(--color-ok)]' : 'text-[var(--color-bad)]'
              }`}
            >
              {gates.productionOpenForStudent ? 'LIVE' : gates.deadlinePassed ? 'ENDED' : 'PAUSED'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--color-ink)]">Submissions</p>
              <p className="text-[11px] text-[var(--color-ink-muted)] truncate">
                {gates.collectionOpenFlag ? 'Open to class' : 'Paused'}
              </p>
            </div>
            <AnimatedSwitch
              checked={gates.collectionOpenFlag}
              disabled={!isSuperAdmin || busyAction === 'COLLECTION_OPEN'}
              onChange={() =>
                void handleToggleConfigBool(
                  'COLLECTION_OPEN',
                  gates.collectionOpenFlag ? 'TRUE' : 'FALSE',
                  'Toggle live student submissions on or off anytime.'
                )
              }
              label="Toggle student submissions open or paused"
            />
          </div>

          <ul className="space-y-2 text-xs text-[var(--color-ink-secondary)]">
            <li className="flex items-start justify-between gap-2">
              <span>59-student roster</span>
              <span className="font-mono tabular-nums text-[var(--color-ink)]">{realCohortCount}/59</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <label htmlFor="admin-quick-active-semester">Active semester</label>
              <select
                id="admin-quick-active-semester"
                value={gates.activeSemester}
                disabled={!isSuperAdmin || busyAction === 'ACTIVE_SEMESTER'}
                onChange={(e) =>
                  void handleSaveTextConfig(
                    'ACTIVE_SEMESTER',
                    e.target.value,
                    'Active semester (I–X) shown to students for submissions.'
                  )
                }
                aria-label="Active semester shown to students"
                className="font-mono text-xs text-[var(--color-ink)] bg-[var(--color-canvas)] border border-[var(--color-line-strong)] focus:border-[var(--color-accent-border)] rounded-lg px-2 py-1 min-h-[30px] disabled:opacity-60 cursor-pointer outline-none"
              >
                {SEMESTER_OPTIONS.map((sem) => (
                  <option key={sem} value={sem}>
                    Sem {sem}
                  </option>
                ))}
              </select>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>Deadline</span>
              <span className="font-mono text-[var(--color-ink)]">
                {gates.deadlineDate ? formatUtcInTimezone(gates.deadlineDate, displayTz).split(',')[0] : 'None'}
              </span>
            </li>
            <li className="flex items-start justify-between gap-2">
              <span>Subject credits</span>
              <span className="font-mono tabular-nums">
                {(data?.subjectMaster || []).filter((s) => s.officialCredits.trim() !== '').length}/{(data?.subjectMaster || []).length}
              </span>
            </li>
          </ul>
          <div className="pt-2 border-t border-[var(--color-line)] space-y-2.5 text-[11px] font-mono">
            <span className={gates.productionOpenForStudent ? 'text-[var(--color-ok)] font-semibold' : 'text-[var(--color-bad)] font-semibold'}>
              {gates.productionOpenForStudent
                ? gates.deadlineDate
                  ? 'LIVE · Optional deadline set'
                  : 'LIVE · No deadline'
                : gates.deadlinePassed
                  ? 'CLOSED · Deadline passed'
                  : 'PAUSED · Admin hold'}
            </span>
            {isSuperAdmin && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleOpenEverything()}
                className="btn-motion w-full min-h-[36px] px-3 py-1.5 text-[11px] font-sans font-semibold text-[#050e0b] bg-[var(--color-ok)] hover:opacity-95 disabled:opacity-50 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {busyAction === 'open_all' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                <span>Open all &amp; mark ready</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <main className="min-w-0 flex-1 space-y-6">
        {/* Top Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-line)] pb-5">
          <div className="space-y-0.5">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--color-ink)]">
              Class dashboard
            </h1>
            <p className="text-xs font-mono text-[var(--color-ink-muted)] tabular-nums">
              {includeSynthetic ? 'Including synthetic test data' : 'Class records only (synthetic hidden)'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="btn-motion px-3 py-2 text-xs font-medium text-[var(--color-ink-secondary)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] hover:bg-[var(--color-surface-subtle)] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              disabled={!data}
              onClick={() => data && exportFinalResultsCsv(scopedDerivedRows, data.subjectMaster, includeSynthetic)}
              className="btn-motion px-3 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{semesterFilter === 'ALL' ? 'Final CSV (I–X)' : `Final CSV (Sem ${semesterFilter})`}</span>
            </button>

            <button
              type="button"
              disabled={!data}
              onClick={() => data && exportAllRevisionsCsv(data, includeSynthetic)}
              className="btn-motion px-3 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              <span>All Revisions CSV</span>
            </button>

            <button
              type="button"
              disabled={!data || busyAction === 'sheets_sync'}
              onClick={() => {
                if (configuredSheetId) {
                  setShowSheetsSyncModal(true);
                } else {
                  setTab('config');
                  notify('err', 'Add a Google Spreadsheet ID or create a new sheet in Config & Subjects to sync.');
                }
              }}
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-semibold text-[#050e0b] bg-[var(--color-ok)] hover:opacity-95 disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              <span>Sync Google Sheets</span>
            </button>

            <button
              type="button"
              disabled={!data}
              onClick={() => data && exportFullWorkbookXlsx(data, includeSynthetic)}
              className="btn-motion btn-gold min-h-[38px] px-3.5 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Workbook (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Last Google Sheets Sync Confirmation Banner */}
        {lastSheetsSync && (
          <div className="animate-toast-in rounded-xl border border-[var(--color-ok-border)] bg-[var(--color-ok-soft)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[var(--color-ok)] space-y-0.5">
              <p className="font-semibold">
                Synced to Google Sheets: {lastSheetsSync.title}
              </p>
              <p className="font-mono">
                {lastSheetsSync.tabCounts.map((t) => `${t.title}: ${t.rows}`).join(' · ')}
                {lastSheetsSync.includeSynthetic ? ' (includes synthetic)' : ' (production only)'}
              </p>
            </div>
            <a
              href={lastSheetsSync.spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-motion inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--color-ok)] bg-[var(--color-surface-elevated)] border border-[var(--color-ok-border)] rounded-lg whitespace-nowrap shrink-0"
            >
              <span>Open spreadsheet</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {/* Synthetic Test Data Controls (Excluded from production by default) */}
        {hasSyntheticData && (
          <div className="animate-toast-in rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[var(--color-warn)] space-y-0.5">
              <p className="font-semibold">
                Synthetic test data detected ({syntheticCounts.roster} roster, {syntheticCounts.history} submission docs)
              </p>
              <p className="text-[var(--color-ink-secondary)]">
                Hidden from class counts and exports by default. Toggle below only when previewing test data.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0 flex-wrap">
              <AnimatedSwitch
                checked={includeSynthetic}
                onChange={() => setIncludeSynthetic((v) => !v)}
                label="Include synthetic test data"
                onText="Synthetic on"
                offText="Class only"
              />
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => setShowCleanupModal(true)}
                  className="btn-motion inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--color-bad)] bg-[var(--color-surface-elevated)] border border-[var(--color-bad-border)] hover:bg-[var(--color-bad-soft)] rounded-lg cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clean up test data</span>
                </button>
              )}
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className={`animate-toast-in rounded-lg border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
              toast.kind === 'ok'
                ? 'border-[var(--color-ok-border)] bg-[var(--color-ok-soft)] text-[var(--color-ok)]'
                : 'border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] text-[var(--color-bad)]'
            }`}
          >
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* KPI Summary Strip (Single elevation, hairline-divided) */}
        <StaggerGroup className="luxury-card rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] overflow-hidden">
          {[
            {
              label: includeSynthetic ? 'Active roster (incl. test)' : 'Active roster',
              value: stats.expected,
              sub: includeSynthetic ? 'Class + synthetic' : 'Batch 2025 cohort',
            },
            { label: 'Submitted', value: stats.submitted, sub: 'Latest saved entry' },
            { label: 'Not submitted', value: stats.notSubmitted, sub: 'Still pending' },
            { label: 'Flagged for review', value: stats.flagged, sub: 'OCR edits or unmatched' },
          ].map((kpi) => (
            <StaggerItem key={kpi.label} className="px-5 py-4 space-y-1">
              <p className="text-xs font-medium text-[var(--color-ink-muted)]">{kpi.label}</p>
              <p className="font-display text-3xl sm:text-4xl font-semibold tabular-nums text-[var(--color-ink)]">
                {loading ? <span className="inline-block h-7 w-12 rounded skeleton-obsidian align-middle" /> : kpi.value}
              </p>
              <p className="text-xs text-[var(--color-ink-secondary)]">{kpi.sub}</p>
            </StaggerItem>
          ))}
        </StaggerGroup>

        {/* Prominent Readiness Banner (visible on all admin tabs whenever anything is paused or missing) */}
        {!loading &&
          isSuperAdmin &&
          data &&
          (!gates.productionOpenForStudent ||
            realCohortCount < OFFICIAL_BATCH_2025_ROSTER.length ||
            (data.subjectMaster || []).length === 0 ||
            (data.subjectMaster || []).some((s) => !s.activeForCollection)) && (
            <section className="rounded-2xl border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                  Finish opening mark collection ({realCohortCount}/{OFFICIAL_BATCH_2025_ROSTER.length} roster ·{' '}
                  {gates.productionOpenForStudent ? 'submissions open' : 'submissions paused'})
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)] max-w-[65ch]">
                  One click opens all live settings, clears any blocking deadline, enables every subject, and loads all 59 {OFFICIAL_BATCH_LABEL} classmates (roll {EXCLUDED_SERIAL_NO} excluded) without touching existing Google links.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {realCohortCount < OFFICIAL_BATCH_2025_ROSTER.length && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setShowOfficialImportModal(true)}
                    className="btn-motion min-h-[42px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>Preview 59 roster</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleOpenEverything()}
                  className="btn-motion btn-gold min-h-[42px] px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {busyAction === 'open_all' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  <span>Open all &amp; mark ready</span>
                </button>
              </div>
            </section>
          )}

        {/* Empty Cohort Setup Helper */}
        {!loading && isSuperAdmin && data && realCohortCount === 0 && !hasSyntheticData && (
          <section className="rounded-2xl border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[var(--color-ink)]">
                Initialize class config or test sample records
              </h2>
              <p className="text-sm text-[var(--color-ink-secondary)] max-w-[60ch]">
                Seed the default open config and starter subjects first, or optionally load 5 tagged sample entries.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleInitDefaults()}
                className="btn-motion min-h-[40px] px-4 py-2 text-xs font-semibold text-[var(--color-accent)] bg-[var(--color-surface-elevated)] border border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === 'init' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <Database className="h-3.5 w-3.5" />
                <span>Initialize Config &amp; Subjects</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSeedSamples()}
                className="btn-motion btn-gold min-h-[40px] px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === 'seed' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Load Sample Cohort</span>
              </button>
            </div>
          </section>
        )}

        {/* TAB 1: Final Results Derived Table */}
        {tab === 'results' && (
          <section key="tab-results" className="animate-panel-swap rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
            {/* 10-Semester Filter Bar */}
            <div className="px-4 pt-3 bg-[var(--color-canvas)]/50">
              <SlidingTabs<SemesterCode | 'ALL'>
                variant="underline"
                ariaLabel="Filter results by semester"
                value={semesterFilter}
                onChange={(next) => {
                  setSemesterFilter(next);
                  setSelectedRowRef(null);
                  setInspectedSubmissionId(null);
                }}
                items={[
                  { id: 'ALL', label: 'All (I–X)' },
                  ...SEMESTER_OPTIONS.map((sem) => ({ id: sem, label: `Sem ${sem}` })),
                ]}
              />
            </div>

            <div className="p-4 border-b border-[var(--color-line)] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="h-4 w-4 text-[var(--color-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search register no, name, code, grade…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-sm text-[var(--color-ink)]"
                />
              </div>

              <SlidingTabs<ResultFilter>
                ariaLabel="Filter result state"
                value={filter}
                onChange={setFilter}
                items={[
                  { id: 'all', label: 'All' },
                  { id: 'submitted', label: 'Submitted' },
                  { id: 'not_submitted', label: 'Not Submitted' },
                  { id: 'flagged', label: 'Flagged' },
                  { id: 'u_grade', label: 'U Grade' },
                ]}
              />
            </div>

            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-11 rounded-lg skeleton-obsidian" />
                ))}
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <p className="text-sm font-semibold text-[var(--color-ink)]">No matching roster records</p>
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  Import the 59-student roster in Roster Manager, toggle synthetic test visibility, or adjust your search.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Stacked Result Cards */}
                <div className="md:hidden divide-y divide-[var(--color-line)]">
                  {filteredRows.map((row) => {
                    const rowKey = `m-${row.roster.registerNumberText}__${row.semester || 'NONE'}`;
                    const notes = [
                      row.hasUGrade ? 'Grade U' : null,
                      row.hasNonGradeStatus ? 'Non-grade' : null,
                      row.hasCorrectedFields ? 'OCR edited' : null,
                      row.hasUnmatchedCourses ? 'Unmatched' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <button
                        key={rowKey}
                        type="button"
                        onClick={() => {
                          setSelectedRowRef({
                            reg: row.roster.registerNumberText,
                            semester: row.semester || undefined,
                          });
                          setInspectedSubmissionId(null);
                        }}
                        className="w-full text-left px-4 py-4 space-y-2 hover:bg-[var(--color-surface-subtle)]/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[var(--color-ink)] truncate">
                              {row.roster.officialName}
                            </p>
                            <p className="font-mono text-[11px] tabular-nums text-[var(--color-ink-muted)] mt-0.5">
                              {row.roster.registerNumberText}
                              {row.roster.isSyntheticSample ? ' · synthetic' : ''}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 ${
                              row.submissionStateLabel === 'SUBMITTED'
                                ? 'text-[var(--color-ok)]'
                                : row.submissionStateLabel === 'PENDING_REVIEW'
                                  ? 'text-[var(--color-warn)]'
                                  : 'text-[var(--color-ink-muted)]'
                            }`}
                          >
                            {row.submissionStateLabel === 'SUBMITTED'
                              ? 'Submitted'
                              : row.submissionStateLabel === 'PENDING_REVIEW'
                                ? 'Pending'
                                : 'Missing'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-xs font-mono tabular-nums">
                          <span className="text-[var(--color-ink-secondary)]">
                            Sem {row.summary?.semester || '—'} · {row.latest ? `r${row.latest.revisionNo}` : '—'}
                          </span>
                          <span className="flex items-center gap-3">
                            <span className="text-[var(--color-accent)] font-semibold">
                              GPA {row.summary?.semesterIiiGpa || '—'}
                            </span>
                            <span className="text-[var(--color-ink-secondary)]">
                              CGPA {row.summary?.cgpaUpToSemesterIii || '—'}
                            </span>
                          </span>
                        </div>
                        {notes && (
                          <p className="text-[11px] text-[var(--color-warn)]">{notes}</p>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Desktop Hairline Results Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-xs text-[var(--color-ink-muted)]">
                      <th className="px-4 py-3 font-medium">Register No.</th>
                      <th className="px-4 py-3 font-medium">Official Name</th>
                      <th className="px-4 py-3 font-medium">State</th>
                      <th className="px-4 py-3 font-medium">Sem</th>
                      <th className="px-4 py-3 font-medium text-right">Rev</th>
                      <th className="px-4 py-3 font-medium text-right">Sem GPA</th>
                      <th className="px-4 py-3 font-medium text-right">CGPA</th>
                      <th className="px-4 py-3 font-medium">Review Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {filteredRows.map((row) => {
                      const rowKey = `${row.roster.registerNumberText}__${row.semester || 'NONE'}`;
                      const isSelected =
                        selectedRowRef?.reg === row.roster.registerNumberText &&
                        selectedRowRef?.semester === (row.semester || undefined);
                      return (
                      <tr
                        key={rowKey}
                        onClick={() => {
                          setSelectedRowRef({
                            reg: row.roster.registerNumberText,
                            semester: row.semester || undefined,
                          });
                          setInspectedSubmissionId(null);
                        }}
                        className={`row-motion cursor-pointer ${
                          isSelected ? 'bg-[var(--color-accent-soft)]/70' : 'hover:bg-[var(--color-surface-subtle)]/70'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[var(--color-ink)] whitespace-nowrap">
                          {row.roster.registerNumberText}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-[var(--color-ink)] whitespace-nowrap">
                          {row.roster.officialName}
                          {row.roster.isSyntheticSample && (
                            <span className="ml-2 text-xs font-mono text-[var(--color-warn)]">(synthetic)</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          {row.submissionStateLabel === 'SUBMITTED' ? (
                            <span className="text-[var(--color-ok)] font-semibold">Submitted</span>
                          ) : row.submissionStateLabel === 'PENDING_REVIEW' ? (
                            <span className="text-[var(--color-warn)] font-semibold">Pending</span>
                          ) : (
                            <span className="text-[var(--color-ink-muted)]">Not submitted</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[var(--color-ink-secondary)] whitespace-nowrap">
                          {row.summary?.semester || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums text-[var(--color-ink-secondary)]">
                          {row.latest ? `r${row.latest.revisionNo}` : '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums text-[var(--color-ink)] font-semibold">
                          {row.summary?.semesterIiiGpa || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums text-[var(--color-ink-secondary)]">
                          {row.summary?.cgpaUpToSemesterIii || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[var(--color-ink-secondary)] whitespace-nowrap">
                          {[
                            row.hasUGrade ? 'Grade U' : null,
                            row.hasNonGradeStatus ? 'Non-grade status' : null,
                            row.hasCorrectedFields ? 'OCR edited' : null,
                            row.hasUnmatchedCourses ? 'Unmatched course' : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        )}

        {/* TAB 2: Roster Manager */}
        {tab === 'roster' && data && (
          <div key="tab-roster" className="animate-panel-swap space-y-6">
            {isSuperAdmin && (
              <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-[var(--color-ink)]">
                      {OFFICIAL_BATCH_LABEL} official roster
                    </h2>
                    <p className="text-xs text-[var(--color-ink-secondary)]">
                      <span className="font-mono tabular-nums">{OFFICIAL_BATCH_2025_ROSTER.length} eligible students</span>
                      <span aria-hidden="true"> · </span>
                      <span>Roll {EXCLUDED_SERIAL_NO} (<span className="font-mono tabular-nums">{EXCLUDED_ROLL_NUMBER}</span>) excluded</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums text-[var(--color-ink)]">{realCohortCount}/{OFFICIAL_BATCH_2025_ROSTER.length} loaded</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={downloadOfficialRosterCsv}
                      className="btn-motion inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download official CSV</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setShowOfficialImportModal(true)}
                      className="btn-motion btn-gold inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 text-xs rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {busyAction === 'official_import' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Users className="h-3.5 w-3.5" />
                      )}
                      <span>Import official 59-student roster</span>
                    </button>
                  </div>
                </div>
                {hasExcludedRoll14 && (
                  <div className="rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-2.5 text-xs text-[var(--color-warn)] flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      Excluded roll number {EXCLUDED_SERIAL_NO} (<span className="font-mono tabular-nums">{EXCLUDED_ROLL_NUMBER}</span>) is currently present in Firestore. Use the delete icon in the table below if you want to remove it.
                    </span>
                  </div>
                )}
              </section>
            )}

            {isSuperAdmin && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={(e) => void handleAddRoster(e)}
                  className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4"
                >
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-[var(--color-ink)]">Add or update student</h2>
                    <p className="text-xs text-[var(--color-ink-secondary)]">
                      Email must end in @{REQUIRED_STUDENT_EMAIL_DOMAIN} with local part matching register number exactly. Existing Google links are preserved on update.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <input
                      type="text"
                      required
                      placeholder="Register number (plain text, e.g. 2503717673821018)"
                      value={newReg}
                      onChange={(e) => setNewReg(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[var(--color-line-strong)] px-3 text-sm font-mono text-[var(--color-ink)]"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Official student name"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[var(--color-line-strong)] px-3 text-sm text-[var(--color-ink)]"
                    />
                    <input
                      type="email"
                      required
                      placeholder={`2503717673821018@${REQUIRED_STUDENT_EMAIL_DOMAIN}`}
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[var(--color-line-strong)] px-3 text-sm text-[var(--color-ink)]"
                    />
                    <label className="flex items-center gap-2 text-xs text-[var(--color-ink-secondary)]">
                      <input
                        type="checkbox"
                        checked={newException}
                        onChange={(e) => setNewException(e.target.checked)}
                        className="accent-[var(--color-accent)]"
                      />
                      <span>Register format exception (lateral entry / approved)</span>
                    </label>
                    {newException && (
                      <input
                        type="text"
                        placeholder="Exception reason"
                        value={newExceptionReason}
                        onChange={(e) => setNewExceptionReason(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-[var(--color-line-strong)] px-3 text-xs text-[var(--color-ink)]"
                      />
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction === 'add_roster'}
                    className="btn-motion btn-gold px-4 py-2 text-sm rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Save roster row</span>
                  </button>
                </form>

                <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-[var(--color-ink)]">Bulk CSV roster import</h2>
                    <p className="text-xs text-[var(--color-ink-secondary)]">
                      Supports quoted fields (RFC-4180) and preserves existing Google links on re-import. Format: register_number,official_name,email,exception_flag,reason
                    </p>
                  </div>
                  <textarea
                    rows={5}
                    placeholder={'2503717673821018,"Kumar, Arjun",2503717673821018@cit.edu.in,FALSE,\n2503717673820007,Kavya Nair,2503717673820007@cit.edu.in,FALSE,'}
                    value={bulkCsvText}
                    onChange={(e) => setBulkCsvText(e.target.value)}
                    className="w-full rounded-lg border border-[var(--color-line-strong)] p-3 text-xs font-mono text-[var(--color-ink)]"
                  />
                  {bulkWarnings.length > 0 && (
                    <div className="rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] p-3 space-y-1 max-h-32 overflow-y-auto">
                      <p className="text-xs font-semibold text-[var(--color-warn)]">Import warnings ({bulkWarnings.length})</p>
                      <ul className="list-disc list-inside text-[11px] text-[var(--color-warn)] space-y-0.5">
                        {bulkWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={!bulkCsvText.trim() || busyAction === 'bulk'}
                    onClick={() => void handleBulkImport()}
                    className="btn-motion btn-gold px-4 py-2 text-sm rounded-xl cursor-pointer"
                  >
                    {busyAction === 'bulk' ? 'Importing…' : 'Import CSV rows'}
                  </button>
                </div>
              </div>
            )}

            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-xs text-[var(--color-ink-muted)]">
                      <th className="px-4 py-3 font-medium">Register Number</th>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Approved Email</th>
                      <th className="px-4 py-3 font-medium">Identity Status</th>
                      <th className="px-4 py-3 font-medium">Google Linked</th>
                      {isSuperAdmin && <th className="px-4 py-3 font-medium text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {visibleRoster.map((r) => (
                      <tr key={r.registerNumberText}>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-[var(--color-ink)]">
                          {r.registerNumberText}
                        </td>
                        <td className="px-4 py-3 text-[var(--color-ink)] font-medium">
                          {r.officialName}
                          {r.registerFormatException && (
                            <span className="ml-2 text-xs text-[var(--color-warn)]">(exception)</span>
                          )}
                          {r.isSyntheticSample && (
                            <span className="ml-2 text-xs font-mono text-[var(--color-warn)]">(synthetic)</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--color-ink-secondary)]">
                          {r.collegeEmailLowercase}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono">{r.identityStatus}</td>
                        <td className="px-4 py-3 text-xs font-mono text-[var(--color-ink-muted)]">
                          {r.googleSub ? `${r.googleSub.slice(0, 10)}…` : 'Unlinked'}
                        </td>
                        {isSuperAdmin && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => setRosterToDelete(r)}
                              className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-bad)] disabled:opacity-50 cursor-pointer"
                              aria-label={`Remove ${r.registerNumberText}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: Config & Subject Credits */}
        {tab === 'config' && data && (
          <div key="tab-config" className="animate-panel-swap space-y-6">
            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-5">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <h2 className="text-base font-semibold text-[var(--color-ink)]">
                    Class settings
                  </h2>
                  <p className="text-xs text-[var(--color-ink-secondary)]">
                    Submissions stay open to your 59 classmates by default with no deadline. Flip COLLECTION_OPEN to FALSE to pause anytime, or add an optional UTC deadline later.
                  </p>
                </div>
                {!isSuperAdmin && (
                  <span className="text-xs font-mono text-[var(--color-ink-muted)]">Read-only</span>
                )}
              </div>

              <div className="divide-y divide-[var(--color-line)]">
                {data.configs.map((cfg) => {
                  const isBool = cfg.value === 'TRUE' || cfg.value === 'FALSE';
                  const isDeadline = cfg.key === 'EDIT_DEADLINE_UTC';
                  const isConsent = cfg.key === 'ACTIVE_CONSENT_VERSION';
                  const isSheetId = cfg.key === 'GOOGLE_SHEETS_SPREADSHEET_ID';
                  const isActiveSemester = cfg.key === 'ACTIVE_SEMESTER';
                  const isSelfRegLocked = cfg.key === 'OPEN_SELF_REGISTRATION';

                  return (
                    <div
                      key={cfg.key}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-mono text-xs font-semibold text-[var(--color-ink)]">{cfg.key}</p>
                        <p className="text-xs text-[var(--color-ink-secondary)]">{cfg.description}</p>
                        {isDeadline && (
                          <p className="text-xs font-mono text-[var(--color-accent)] tabular-nums">
                            Displays to students as:{' '}
                            {formatUtcInTimezone(
                              cfg.timestampValue || (cfg.value ? new Date(cfg.value) : null),
                              displayTz
                            )}
                          </p>
                        )}
                      </div>

                      {isDeadline ? (
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <input
                            type="text"
                            disabled={!isSuperAdmin}
                            placeholder="YYYY-MM-DDTHH:MM:SS.000Z"
                            value={deadlineDraft}
                            onChange={(e) => setDeadlineDraft(e.target.value)}
                            className="min-h-[38px] w-60 rounded-lg border border-[var(--color-line-strong)] px-3 text-xs font-mono text-[var(--color-ink)] disabled:bg-[var(--color-canvas)]"
                          />
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleSaveDeadline()}
                              disabled={busyAction === 'deadline'}
                              className="btn-motion btn-gold px-3.5 py-2 text-xs rounded-lg cursor-pointer"
                            >
                              Save UTC
                            </button>
                          )}
                        </div>
                      ) : isConsent ? (
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <input
                            type="text"
                            disabled={!isSuperAdmin}
                            value={consentDraft}
                            onChange={(e) => setConsentDraft(e.target.value)}
                            className="min-h-[38px] w-56 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs font-mono text-[var(--color-ink)] disabled:opacity-60"
                          />
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveTextConfig(
                                  'ACTIVE_CONSENT_VERSION',
                                  consentDraft,
                                  'Class notice version tag recorded with each student entry.'
                                )
                              }
                              disabled={busyAction === 'ACTIVE_CONSENT_VERSION'}
                              className="btn-motion btn-gold px-3.5 py-2 text-xs rounded-lg cursor-pointer"
                            >
                              Save
                            </button>
                          )}
                        </div>
                      ) : isSheetId ? (
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <input
                            type="text"
                            disabled={!isSuperAdmin}
                            placeholder="Spreadsheet ID (optional)"
                            value={sheetIdDraft}
                            onChange={(e) => setSheetIdDraft(e.target.value)}
                            className="min-h-[38px] w-60 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs font-mono text-[var(--color-ink)] disabled:opacity-60"
                          />
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                const cleaned = sheetIdDraft.trim() ? extractSpreadsheetId(sheetIdDraft) : '';
                                if (sheetIdDraft.trim() && !cleaned) {
                                  notify('err', 'Enter a valid Google Spreadsheet ID or full Google Sheets URL.');
                                  return;
                                }
                                void handleSaveTextConfig(
                                  'GOOGLE_SHEETS_SPREADSHEET_ID',
                                  cleaned,
                                  'Optional destination Google Spreadsheet ID for direct admin synchronization.'
                                );
                              }}
                              disabled={busyAction === 'GOOGLE_SHEETS_SPREADSHEET_ID'}
                              className="btn-motion btn-gold px-3.5 py-2 text-xs rounded-lg cursor-pointer"
                            >
                              Save
                            </button>
                          )}
                        </div>
                      ) : isActiveSemester ? (
                        <select
                          disabled={!isSuperAdmin || busyAction === 'ACTIVE_SEMESTER'}
                          value={(SEMESTER_OPTIONS as readonly string[]).includes(cfg.value) ? cfg.value : gates.activeSemester}
                          onChange={(e) =>
                            void handleSaveTextConfig(
                              'ACTIVE_SEMESTER',
                              e.target.value,
                              'Default semester (I–X) pre-selected for students submitting new results.'
                            )
                          }
                          className="min-h-[38px] w-40 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs font-mono text-[var(--color-ink)] disabled:opacity-60"
                        >
                          {SEMESTER_OPTIONS.map((sem) => (
                            <option key={sem} value={sem}>
                              Semester {sem}
                            </option>
                          ))}
                        </select>
                      ) : isSelfRegLocked ? (
                        <span className="font-mono text-xs font-semibold text-[var(--color-ink-muted)] px-3 py-1.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)]">
                          FALSE (locked)
                        </span>
                      ) : isBool ? (
                        <AnimatedSwitch
                          checked={cfg.value === 'TRUE'}
                          disabled={!isSuperAdmin || busyAction === cfg.key}
                          onChange={() => void handleToggleConfigBool(cfg.key, cfg.value, cfg.description)}
                          label={`Toggle ${cfg.key}`}
                          onText="TRUE"
                          offText="FALSE"
                        />
                      ) : (
                        <span className="font-mono text-xs text-[var(--color-ink)]">{cfg.value}</span>
                      )}
                    </div>
                  );
                })}
                {!data.configs.some((c) => c.key === 'ACTIVE_SEMESTER') && (
                  <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-mono text-xs font-semibold text-[var(--color-ink)]">ACTIVE_SEMESTER</p>
                      <p className="text-xs text-[var(--color-ink-secondary)]">
                        Default semester (I–X) pre-selected for students submitting new results.
                      </p>
                    </div>
                    <select
                      disabled={!isSuperAdmin || busyAction === 'ACTIVE_SEMESTER'}
                      value={gates.activeSemester}
                      onChange={(e) =>
                        void handleSaveTextConfig(
                          'ACTIVE_SEMESTER',
                          e.target.value,
                          'Default semester (I–X) pre-selected for students submitting new results.'
                        )
                      }
                      className="min-h-[38px] w-40 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs font-mono text-[var(--color-ink)] disabled:opacity-60"
                    >
                      {SEMESTER_OPTIONS.map((sem) => (
                        <option key={sem} value={sem}>
                          Semester {sem}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </section>

            {/* Direct Google Sheets Synchronization Controls */}
            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-[var(--color-accent)]" />
                  <h2 className="text-base font-semibold text-[var(--color-ink)]">
                    Direct Google Sheets synchronization
                  </h2>
                </div>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  Writes 5 managed tabs (<strong>Final_Results</strong>, <strong>All_Revisions</strong>, <strong>Roster</strong>, <strong>OCR_Audit</strong>, <strong>Admin_Corrections</strong>) as plain text so 16-digit register numbers are never rounded or treated as formulas. Synthetic test rows are excluded unless toggled on.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-4 space-y-3">
                  <p className="text-xs font-semibold text-[var(--color-ink)]">Sync to configured spreadsheet</p>
                  <p className="text-xs font-mono text-[var(--color-ink-muted)] break-all">
                    {configuredSheetId ? `Target ID: ${configuredSheetId}` : 'No Spreadsheet ID configured yet.'}
                  </p>
                  <button
                    type="button"
                    disabled={!configuredSheetId || !data || busyAction !== null}
                    onClick={() => setShowSheetsSyncModal(true)}
                    className="btn-motion inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#050e0b] bg-[var(--color-ok)] hover:opacity-95 disabled:opacity-50 rounded-xl cursor-pointer"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    <span>Sync now (with confirmation)</span>
                  </button>
                </div>

                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-4 space-y-3">
                  <p className="text-xs font-semibold text-[var(--color-ink)]">Create &amp; sync a new spreadsheet</p>
                  <input
                    type="text"
                    value={newSheetTitle}
                    onChange={(e) => setNewSheetTitle(e.target.value)}
                    placeholder="Spreadsheet title"
                    className="w-full min-h-[36px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
                  />
                  <button
                    type="button"
                    disabled={!data || busyAction !== null}
                    onClick={() => void handleCreateAndSyncSheet()}
                    className="btn-motion btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded-xl cursor-pointer"
                  >
                    {busyAction === 'sheets_create' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create &amp; sync Google Sheet</span>
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[var(--color-ink-muted)]">
                Access tokens are kept in browser memory only and cleared on sign-out. Manual CSV, All-Revisions CSV, and Excel (.xlsx) exports remain available above at all times.
              </p>
            </section>

            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-5">
              <div className="space-y-0.5">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Subject master &amp; credits (all semesters)
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  Manage courses for Semesters I–X (or ALL). Weighted GPA consistency warnings remain disabled until official subject credits are confirmed by academic authority. Do not invent credit weights or grade-to-GP mappings.
                </p>
              </div>

              {isSuperAdmin && (
                <form
                  onSubmit={(e) => void handleAddSubject(e)}
                  className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5"
                >
                  <input
                    type="text"
                    required
                    placeholder="Course code"
                    value={newSubjCode}
                    onChange={(e) => setNewSubjCode(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2.5 text-xs font-mono text-[var(--color-ink)]"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Official course title"
                    value={newSubjName}
                    onChange={(e) => setNewSubjName(e.target.value)}
                    className="sm:col-span-2 min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2.5 text-xs text-[var(--color-ink)]"
                  />
                  <select
                    value={newSubjType}
                    onChange={(e) => setNewSubjType(e.target.value as SubjectMasterRecord['courseType'])}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2 text-xs text-[var(--color-ink)]"
                  >
                    <option value="REGULAR">REGULAR</option>
                    <option value="HUMAN_VALUES">HUMAN_VALUES</option>
                    <option value="OPTIONAL">OPTIONAL</option>
                  </select>
                  <select
                    value={newSubjSemester}
                    onChange={(e) => setNewSubjSemester(e.target.value as SemesterCode | 'ALL')}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2 text-xs font-mono text-[var(--color-ink)]"
                  >
                    <option value="ALL">ALL</option>
                    {SEMESTER_OPTIONS.map((sem) => (
                      <option key={sem} value={sem}>
                        Sem {sem}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Credits"
                      value={newSubjCredits}
                      onChange={(e) => setNewSubjCredits(e.target.value)}
                      className="min-w-0 flex-1 min-h-[38px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2 text-xs font-mono text-[var(--color-ink)]"
                    />
                    <button
                      type="submit"
                      disabled={busyAction === 'add_subject'}
                      className="btn-motion btn-gold min-h-[38px] px-3.5 text-xs rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] text-xs text-[var(--color-ink-muted)]">
                      <th className="py-2 pr-4 font-medium">Code</th>
                      <th className="py-2 pr-4 font-medium">Official Course Name</th>
                      <th className="py-2 pr-4 font-medium">Sem</th>
                      <th className="py-2 pr-4 font-medium">Type</th>
                      <th className="py-2 pr-4 font-medium">Credits</th>
                      {isSuperAdmin && <th className="py-2 text-right font-medium">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {data.subjectMaster.map((s) => (
                      <tr key={s.courseCode}>
                        <td className="py-2.5 pr-4 font-mono text-xs text-[var(--color-accent)] font-semibold">
                          {s.courseCode}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-[var(--color-ink)]">{s.officialCourseName}</td>
                        <td className="py-2.5 pr-4 font-mono text-xs text-[var(--color-ink-secondary)]">
                          {s.semester || 'ALL'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-xs text-[var(--color-ink-muted)]">{s.courseType}</td>
                        <td className="py-2.5 pr-4">
                          <input
                            type="text"
                            disabled={!isSuperAdmin}
                            placeholder="Unconfirmed"
                            value={creditsDrafts[s.courseCode] || ''}
                            onChange={(e) =>
                              setCreditsDrafts((prev) => ({ ...prev, [s.courseCode]: e.target.value }))
                            }
                            className="w-24 min-h-[34px] rounded border border-[var(--color-line-strong)] px-2 text-xs font-mono disabled:bg-[var(--color-canvas)]"
                          />
                        </td>
                        {isSuperAdmin && (
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={async () => {
                                  setBusyAction(`credits:${s.courseCode}`);
                                  try {
                                    await updateSubjectCredits(s, creditsDrafts[s.courseCode] || '', user.uid);
                                    notify('ok', `Updated credits for ${s.courseCode}.`);
                                    await loadData();
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : `Failed to update credits for ${s.courseCode}.`);
                                  } finally {
                                    setBusyAction(null);
                                  }
                                }}
                                className="px-2.5 py-1 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded disabled:opacity-50 cursor-pointer"
                              >
                                {busyAction === `credits:${s.courseCode}` ? 'Saving…' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={async () => {
                                  setBusyAction(`delete_subject:${s.courseCode}`);
                                  try {
                                    await deleteSubjectMasterEntry(s.courseCode);
                                    notify('ok', `Removed ${s.courseCode} from subject master.`);
                                    await loadData();
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : `Failed to remove ${s.courseCode}.`);
                                  } finally {
                                    setBusyAction(null);
                                  }
                                }}
                                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-bad)] disabled:opacity-50 cursor-pointer"
                                aria-label={`Delete ${s.courseCode}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* TAB 4: Corrections Audit & Admin Allowlist */}
        {tab === 'audit' && data && (
          <div key="tab-audit" className="animate-panel-swap space-y-6">
            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4">
              <h2 className="text-base font-semibold text-[var(--color-ink)]">
                Admin corrections log ({data.corrections.length})
              </h2>
              {data.corrections.length === 0 ? (
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  No admin correction revisions have been recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--color-line)] text-[var(--color-ink-muted)]">
                        <th className="py-2 pr-3 font-medium">Register No.</th>
                        <th className="py-2 pr-3 font-medium">Field</th>
                        <th className="py-2 pr-3 font-medium">Previous → Corrected</th>
                        <th className="py-2 pr-3 font-medium">Reason</th>
                        <th className="py-2 font-medium">Admin &amp; Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line)]">
                      {data.corrections.map((c) => (
                        <tr key={c.correctionId}>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">{c.registerNumberText}</td>
                          <td className="py-2.5 pr-3 font-mono">{c.fieldKey}</td>
                          <td className="py-2.5 pr-3 font-mono">
                            {c.previousValue || '—'} → <strong>{c.correctedValue}</strong>
                          </td>
                          <td className="py-2.5 pr-3 text-[var(--color-ink-secondary)]">{c.reason}</td>
                          <td className="py-2.5 text-[var(--color-ink-muted)] whitespace-nowrap">
                            {c.adminEmail} · {formatUtcInTimezone(c.createdAtUtc, displayTz)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[var(--color-accent)]" />
                  <h2 className="text-base font-semibold text-[var(--color-ink)]">Admin allowlist &amp; least-privilege roles</h2>
                </div>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  <strong>{BOOTSTRAP_ADMIN_EMAIL}</strong> remains the sole authorized super-admin until additional faculty/coordinator accounts are supplied. Assign <strong>READ_ONLY_ADMIN</strong> for review/export only, or <strong>RESULT_ADMIN</strong> for audited correction revisions without roster/config privileges.
                </p>
              </div>

              {isSuperAdmin && (
                <form
                  onSubmit={(e) => void handleAddAdmin(e)}
                  className="grid grid-cols-1 sm:grid-cols-4 gap-3 pb-4 border-b border-[var(--color-line)]"
                >
                  <input
                    type="text"
                    required
                    placeholder="Admin Firebase UID"
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] px-3 text-xs font-mono"
                  />
                  <input
                    type="email"
                    required
                    placeholder="Admin email"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] px-3 text-xs"
                  />
                  <select
                    value={newAdminRole}
                    onChange={(e) => setNewAdminRole(e.target.value as AdminRole)}
                    className="min-h-[38px] rounded-lg border border-[var(--color-line-strong)] px-3 text-xs"
                  >
                    <option value="READ_ONLY_ADMIN">READ_ONLY_ADMIN</option>
                    <option value="RESULT_ADMIN">RESULT_ADMIN</option>
                    <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                  </select>
                  <button
                    type="submit"
                    disabled={busyAction === 'add_admin'}
                    className="btn-motion btn-gold min-h-[38px] px-4 text-xs rounded-xl cursor-pointer"
                  >
                    Grant role
                  </button>
                </form>
              )}

              <div className="text-xs space-y-2">
                <div className="flex items-center justify-between py-2 border-b border-[var(--color-line)]">
                  <span className="font-mono text-[var(--color-ink)]">{BOOTSTRAP_ADMIN_EMAIL} (bootstrap rule)</span>
                  <span className="font-mono text-[var(--color-accent)] font-semibold">SUPER_ADMIN</span>
                </div>
                {data.admins.map((a) => (
                  <div key={a.id} className="flex items-center justify-between py-2 border-b border-[var(--color-line)] last:border-0">
                    <div>
                      <p className="font-medium text-[var(--color-ink)]">{a.emailLowercase}</p>
                      <p className="font-mono text-[var(--color-ink-muted)]">{a.googleSub}</p>
                    </div>
                    <span className="font-mono text-[var(--color-ink-secondary)]">{a.role}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Google Sheets Overwrite Confirmation Modal (no window.confirm) */}
      <AnimatePresence>
      {showSheetsSyncModal && data && (
        <motion.div
          key="modal-sheets"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4"
          onClick={() => setShowSheetsSyncModal(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={LUXURY_SPRING}
            className="luxury-card-elevated w-full max-w-md rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <UploadCloud className="h-5 w-5 text-[var(--color-accent)] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Confirm Google Sheets sync
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  This will clear and replace the 5 managed tabs (<strong>Final_Results</strong>, <strong>All_Revisions</strong>, <strong>Roster</strong>, <strong>OCR_Audit</strong>, <strong>Admin_Corrections</strong>) in spreadsheet:
                </p>
                <p className="font-mono text-xs text-[var(--color-ink)] bg-[var(--color-canvas)] border border-[var(--color-line)] rounded-lg px-2.5 py-1.5 break-all">
                  {configuredSheetId}
                </p>
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  Scope: <strong>{includeSynthetic ? 'Including synthetic test data' : 'Class records only'}</strong> · {stats.expected} roster row(s).
                </p>
                <p className="text-[11px] text-[var(--color-ink-muted)]">
                  Unrelated tabs in the spreadsheet will not be modified. Your browser may prompt you to confirm Google Sheets permission.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSheetsSyncModal(false)}
                className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'sheets_sync'}
                onClick={() => void handleConfirmSyncToSheets()}
                className="btn-motion inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#050e0b] bg-[var(--color-ok)] hover:opacity-95 disabled:opacity-50 rounded-xl cursor-pointer"
              >
                {busyAction === 'sheets_sync' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirm &amp; sync</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Safe Synthetic Cleanup Confirmation Modal (no window.confirm) */}
      <AnimatePresence>
      {showCleanupModal && (
        <motion.div
          key="modal-cleanup"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4"
          onClick={() => setShowCleanupModal(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={LUXURY_SPRING}
            className="luxury-card-elevated w-full max-w-md rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-[var(--color-bad)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Clean up synthetic test data?
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  Deletes only records flagged with <span className="font-mono">isSyntheticSample: true</span> ({syntheticCounts.roster} test roster row(s) and {syntheticCounts.history} test submission(s)). Real class records are untouched.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCleanupModal(false)}
                className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'cleanup_synthetic'}
                onClick={() => void handleConfirmCleanupSynthetic()}
                className="btn-motion inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#050e0b] bg-[var(--color-bad)] hover:opacity-90 disabled:opacity-50 rounded-xl cursor-pointer"
              >
                {busyAction === 'cleanup_synthetic' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Delete test records only</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Official 59-Student Roster Import Confirmation Modal (no window.confirm) */}
      <AnimatePresence>
      {showOfficialImportModal && (
        <motion.div
          key="modal-official-import"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4"
          onClick={() => setShowOfficialImportModal(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={LUXURY_SPRING}
            className="luxury-card-elevated w-full max-w-md rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-[var(--color-accent)] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Import 59-student class roster?
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  Loads S.No 1–13 and 15–60 from <span className="font-medium text-[var(--color-ink)]">{OFFICIAL_BATCH_LABEL}</span> with exact <span className="font-mono">@{REQUIRED_STUDENT_EMAIL_DOMAIN}</span> bindings. Roll {EXCLUDED_SERIAL_NO} (<span className="font-mono tabular-nums">{EXCLUDED_ROLL_NUMBER}</span>) is excluded.
                </p>
                <ul className="text-xs text-[var(--color-ink-secondary)] space-y-1 pt-1 list-disc list-inside">
                  <li>Existing Google account links and active flags are preserved.</li>
                  <li>Overlapping sample roster rows (<span className="font-mono tabular-nums">…1018</span>, <span className="font-mono tabular-nums">…1042</span>) are promoted to real roster entries.</li>
                  <li>Live submissions remain open unless paused in Class status.</li>
                </ul>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowOfficialImportModal(false)}
                className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'official_import'}
                onClick={() => void handleConfirmOfficialImport()}
                className="btn-motion btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded-xl cursor-pointer"
              >
                {busyAction === 'official_import' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Import 59 students</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Delete Roster Entry Confirmation Modal (no window.confirm) */}
      <AnimatePresence>
      {rosterToDelete && (
        <motion.div
          key="modal-delete-roster"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4"
          onClick={() => setRosterToDelete(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={LUXURY_SPRING}
            className="luxury-card-elevated w-full max-w-md rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-[var(--color-bad)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Remove student from roster?
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                  Removes <strong>{rosterToDelete.officialName}</strong> (<span className="font-mono tabular-nums">{rosterToDelete.registerNumberText}</span>) from the class roster.
                  {rosterToDelete.googleSub
                    ? ' Their linked UID lock record will also be cleaned up so the Google account is no longer bound.'
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRosterToDelete(null)}
                className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleConfirmDeleteRoster()}
                className="btn-motion inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#050e0b] bg-[var(--color-bad)] hover:opacity-90 disabled:opacity-50 rounded-xl cursor-pointer"
              >
                {busyAction === `delete_roster:${rosterToDelete.registerNumberText}` && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Remove student</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Slide-Over Student Audit & Correction Drawer */}
      <AnimatePresence>
      {selectedRow && data && (
        <motion.div
          key="drawer-audit"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-50 flex justify-end bg-black/68 backdrop-blur-sm"
          onClick={() => {
            setSelectedRowRef(null);
            setInspectedSubmissionId(null);
          }}
        >
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.34, ease: LUXURY_EASE }}
            className="w-full max-w-2xl bg-[var(--color-surface)] h-full overflow-y-auto border-l border-[var(--color-line)] p-5 sm:p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--color-line)] pb-4">
              <div className="space-y-1">
                <p className="font-mono text-xs text-[var(--color-accent)] tabular-nums">
                  {selectedRow.roster.registerNumberText}
                  {selectedRow.semester ? ` · Sem ${selectedRow.semester}` : ''}
                  {selectedRow.roster.isSyntheticSample ? ' · SYNTHETIC SAMPLE' : ''}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[var(--color-ink)]">
                  {selectedRow.roster.officialName}
                </h2>
                <p className="text-xs text-[var(--color-ink-secondary)]">
                  {selectedRow.roster.collegeEmailLowercase} · {selectedRow.roster.identityStatus}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRowRef(null);
                  setInspectedSubmissionId(null);
                }}
                className="btn-motion p-2 rounded-lg text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-ink)] cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close drawer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {!selectedRow.latest ? (
              <p className="text-sm text-[var(--color-ink-secondary)]">
                This student has no committed submission yet.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-3">
                    <p className="text-[var(--color-ink-muted)]">Viewing Rev</p>
                    <p className="font-mono font-semibold text-sm mt-0.5 tabular-nums text-[var(--color-ink)]">
                      r{inspectedHistoryEntry?.revisionNo ?? selectedRow.latest.revisionNo}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-3">
                    <p className="text-[var(--color-ink-muted)]">
                      Sem {inspectedSummary?.semester || ''} GPA
                    </p>
                    <p className="font-mono font-semibold text-sm mt-0.5 tabular-nums text-[var(--color-accent)]">
                      {inspectedSummary?.semesterIiiGpa || '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-3">
                    <p className="text-[var(--color-ink-muted)]">CGPA</p>
                    <p className="font-mono font-semibold text-sm mt-0.5 tabular-nums text-[var(--color-ink)]">
                      {inspectedSummary?.cgpaUpToSemesterIii || '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-3">
                    <p className="text-[var(--color-ink-muted)]">Source</p>
                    <p className="font-mono font-semibold text-xs mt-1 truncate text-[var(--color-ink)]">
                      {inspectedHistoryEntry?.submissionType || selectedRow.latest.submissionType}
                    </p>
                  </div>
                </div>

                {/* Verified Subjects Table (switches when inspecting an older revision) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                      {activeInspectedSubmissionId === selectedRow.latest.submissionId
                        ? 'Latest verified subjects'
                        : `Historical snapshot (r${inspectedHistoryEntry?.revisionNo}) subjects`}
                    </h3>
                    {activeInspectedSubmissionId !== selectedRow.latest.submissionId && (
                      <button
                        type="button"
                        onClick={() => setInspectedSubmissionId(null)}
                        className="text-xs font-medium text-[var(--color-accent)] cursor-pointer"
                      >
                        Back to latest
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--color-line)] text-[var(--color-ink-muted)]">
                          <th className="py-2 pr-2 font-medium">Code</th>
                          <th className="py-2 pr-2 font-medium">Status</th>
                          <th className="py-2 pr-2 font-medium">Grade</th>
                          <th className="py-2 pr-2 font-medium">GP</th>
                          <th className="py-2 font-medium">OCR / Review</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-line)] font-mono">
                        {inspectedSubjects.map((s) => (
                          <tr key={s.courseCode}>
                            <td className="py-2 pr-2 font-semibold text-[var(--color-ink)]">{s.courseCode}</td>
                            <td className="py-2 pr-2 text-[var(--color-ink-secondary)]">
                              {s.officialStatusCode ? `${RESULT_STATUS_LABELS[s.resultStatus]} (${s.officialStatusCode})` : RESULT_STATUS_LABELS[s.resultStatus]}
                            </td>
                            <td className={`py-2 pr-2 font-semibold ${s.verifiedGrade === 'U' ? 'text-[var(--color-bad)]' : 'text-[var(--color-ink)]'}`}>
                              {s.verifiedGrade || '—'}
                            </td>
                            <td className="py-2 pr-2 tabular-nums">{s.verifiedGradePoint || '—'}</td>
                            <td className={`py-2 ${s.reviewState === 'CORRECTED' ? 'text-[var(--color-warn)] font-semibold' : 'text-[var(--color-ink-muted)]'}`}>
                              {s.reviewState}
                              {s.ocrGrade && s.ocrGrade !== s.verifiedGrade ? ` (OCR: ${s.ocrGrade})` : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Unmatched Courses */}
                {selectedRow.unmatched.length > 0 && (
                  <div className="rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] p-4 space-y-2">
                    <p className="text-xs font-semibold text-[var(--color-warn)] flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Possible electives, arrears, or unmatched courses ({selectedRow.unmatched.length})
                    </p>
                    <ul className="text-xs font-mono text-[var(--color-warn)] space-y-1">
                      {selectedRow.unmatched.map((u, idx) => (
                        <li key={idx}>
                          {u.rawCourseCode} · {u.rawCourseName || 'no title'} · {u.rawGrade || '—'} / {u.rawGradePoint || '—'}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Audited Admin Correction Form */}
                {canCorrect && (
                  <form
                    onSubmit={(e) => void handleApplyCorrection(e)}
                    className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/80 p-4 space-y-3"
                  >
                    <h3 className="text-sm font-semibold text-[var(--color-ink)] flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-[var(--color-accent)]" />
                      <span>Create audited correction revision</span>
                    </h3>
                    <p className="text-xs text-[var(--color-ink-secondary)]">
                      Never overwrites revision {selectedRow.latest.revisionNo}. Commits a brand-new immutable snapshot with your audit reason.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        value={corrFieldKey}
                        onChange={(e) => setCorrFieldKey(e.target.value)}
                        className="min-h-[40px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2.5 text-xs font-mono text-[var(--color-ink)]"
                      >
                        <option value="SEMESTER_III_GPA">Semester GPA (SEMESTER_III_GPA)</option>
                        <option value="CGPA_UP_TO_SEMESTER_III">Cumulative CGPA (CGPA_UP_TO_SEMESTER_III)</option>
                        {selectedRow.subjects.map((s) => (
                          <React.Fragment key={s.courseCode}>
                            <option value={`${s.courseCode}.GRADE`}>{s.courseCode}.GRADE</option>
                            <option value={`${s.courseCode}.GRADE_POINT`}>{s.courseCode}.GRADE_POINT</option>
                            <option value={`${s.courseCode}.STATUS`}>{s.courseCode}.STATUS</option>
                          </React.Fragment>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        placeholder="Corrected value"
                        value={corrValue}
                        onChange={(e) => setCorrValue(e.target.value)}
                        className="min-h-[40px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-3 text-xs font-mono text-[var(--color-ink)]"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Mandatory reason (logged permanently in Admin_Corrections)"
                      value={corrReason}
                      onChange={(e) => setCorrReason(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-3 text-xs text-[var(--color-ink)]"
                    />
                    <button
                      type="submit"
                      disabled={busyAction === 'correction'}
                      className="btn-motion btn-gold px-4 py-2 text-xs rounded-xl cursor-pointer"
                    >
                      Commit revision r{selectedRow.latest.revisionNo + 1}
                    </button>
                  </form>
                )}

                {/* Clickable Revision History List (all revisions accessible) */}
                <div className="space-y-2 border-t border-[var(--color-line)] pt-4">
                  <h3 className="text-sm font-semibold text-[var(--color-ink)]">Revision history (click any revision to inspect)</h3>
                  <ul className="space-y-1.5 text-xs font-mono">
                    {data.history
                      .filter((h) => h.registerNumberText === selectedRow.roster.registerNumberText)
                      .sort((a, b) => {
                        const sa = data.summaries.find((s) => s.submissionId === a.submissionId)?.semester || a.semester || '';
                        const sb = data.summaries.find((s) => s.submissionId === b.submissionId)?.semester || b.semester || '';
                        return sb.localeCompare(sa) || b.revisionNo - a.revisionNo;
                      })
                      .map((h) => {
                        const isActive = h.submissionId === activeInspectedSubmissionId;
                        const semLabel =
                          data.summaries.find((s) => s.submissionId === h.submissionId)?.semester || h.semester || '';
                        return (
                          <li key={h.submissionId}>
                            <button
                              type="button"
                              onClick={() => setInspectedSubmissionId(h.submissionId)}
                              className={`btn-motion w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                                isActive
                                  ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                                  : 'border-[var(--color-line)] hover:bg-[var(--color-surface-subtle)] text-[var(--color-ink)]'
                              }`}
                            >
                              <span>
                                {semLabel ? `Sem ${semLabel} · ` : ''}r{h.revisionNo} · {h.submissionType} · {h.submissionState}
                              </span>
                              <span className="text-[var(--color-ink-muted)] tabular-nums">
                                {formatUtcInTimezone(h.committedAtUtc || h.createdAtUtc, displayTz)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
