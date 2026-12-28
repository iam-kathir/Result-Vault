import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Mail,
  RotateCcw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { SEMESTER_OPTIONS } from '../../data/specConstants';
import {
  buildGroupRollCallMessage,
  copyTextToClipboard,
  PendingStudentEntry,
  REMINDER_TEMPLATES,
  ReminderTemplateId,
  renderReminderText,
} from '../../lib/adminAnalytics';
import { exportPendingStudentsCsv } from '../../lib/exportService';
import {
  detectLinkOrSiteName,
  requestGmailSendToken,
  sendPersonalizedGmail,
} from '../../lib/gmailReminderService';
import { SemesterCode } from '../../types/domain';
import { LUXURY_SPRING, SlidingTabs } from '../MotionPrimitives';

type PendingFilter = 'all' | 'linked' | 'never_signed_in';

interface SendStatusEntry {
  state: 'pending' | 'sending' | 'sent' | 'failed';
  error?: string;
}

interface Props {
  loading: boolean;
  adminEmail: string;
  semesterFilter: SemesterCode | 'ALL';
  activeSemester: SemesterCode;
  onChangeSemester: (next: SemesterCode | 'ALL') => void;
  pendingStudents: PendingStudentEntry[];
  deadlineDate: Date | null;
  displayTimezone: string;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onOpenStudent: (entry: PendingStudentEntry) => void;
}

export function AdminPendingTab({
  loading,
  adminEmail,
  semesterFilter,
  activeSemester,
  onChangeSemester,
  pendingStudents,
  deadlineDate,
  displayTimezone,
  onNotify,
  onOpenStudent,
}: Props) {
  const [subFilter, setSubFilter] = useState<PendingFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [templateId, setTemplateId] = useState<ReminderTemplateId>('gentle');
  const [subjectDraft, setSubjectDraft] = useState<string>(REMINDER_TEMPLATES.gentle.subject);
  const [templateDraft, setTemplateDraft] = useState<string>(REMINDER_TEMPLATES.gentle.body);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Gmail bulk send state
  const [showSendModal, setShowSendModal] = useState<boolean>(false);
  const [sendPhase, setSendPhase] = useState<'confirm' | 'sending' | 'done'>('confirm');
  const [sendTargets, setSendTargets] = useState<PendingStudentEntry[]>([]);
  const [sendStatuses, setSendStatuses] = useState<Record<string, SendStatusEntry>>({});
  const [sendBatchError, setSendBatchError] = useState<string | null>(null);
  const cancelSendRef = useRef<boolean>(false);

  const displaySemester = semesterFilter === 'ALL' ? activeSemester : semesterFilter;

  const counts = useMemo(() => {
    const linked = pendingStudents.filter((p) => p.status === 'LINKED_NOT_SUBMITTED').length;
    const neverSignedIn = pendingStudents.length - linked;
    return { all: pendingStudents.length, linked, neverSignedIn };
  }, [pendingStudents]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pendingStudents.filter((p) => {
      if (subFilter === 'linked' && p.status !== 'LINKED_NOT_SUBMITTED') return false;
      if (subFilter === 'never_signed_in' && p.status !== 'NEVER_SIGNED_IN') return false;
      if (!q) return true;
      return (
        p.officialName.toLowerCase().includes(q) ||
        p.registerNumberText.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q)
      );
    });
  }, [pendingStudents, subFilter, searchQuery]);

  const linkWarning = useMemo(
    () => detectLinkOrSiteName(`${subjectDraft}\n${templateDraft}`),
    [subjectDraft, templateDraft]
  );

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleCopy = async (key: string, text: string, label: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      markCopied(key);
      onNotify('ok', `Copied ${label} to clipboard.`);
    } else {
      onNotify('err', 'Clipboard access was blocked by the browser. Select and copy manually.');
    }
  };

  const selectTemplate = (nextId: ReminderTemplateId) => {
    setTemplateId(nextId);
    setSubjectDraft(REMINDER_TEMPLATES[nextId].subject);
    setTemplateDraft(REMINDER_TEMPLATES[nextId].body);
  };

  const buildStudentVars = (p: PendingStudentEntry | null) => ({
    name: p?.officialName || 'Classmate Name',
    regNo: p?.registerNumberText || '2503717673821001',
    email: p?.email || '2503717673821001@cit.edu.in',
    semester: p?.semester || displaySemester,
    deadlineDate,
    displayTimezone,
    pendingCount: filtered.length,
  });

  const sampleStudent = filtered[0] || pendingStudents[0] || null;
  const liveSubjectPreview = renderReminderText(subjectDraft, buildStudentVars(sampleStudent));
  const livePreview = renderReminderText(templateDraft, buildStudentVars(sampleStudent));

  const bccEmailList = filtered.map((p) => p.email).join(', ');
  const groupRollCall = buildGroupRollCallMessage(filtered, displaySemester, deadlineDate, displayTimezone);

  const openGmailConfirmModal = (targets: PendingStudentEntry[]) => {
    if (targets.length === 0) return;
    cancelSendRef.current = false;
    setSendTargets(targets);
    const initial: Record<string, SendStatusEntry> = {};
    for (const t of targets) {
      initial[t.registerNumberText] = { state: 'pending' };
    }
    setSendStatuses(initial);
    setSendBatchError(null);
    setSendPhase('confirm');
    setShowSendModal(true);
  };

  const executeBatchSend = async (targets: PendingStudentEntry[]) => {
    cancelSendRef.current = false;
    setSendBatchError(null);
    setSendPhase('sending');

    let accessToken = '';
    try {
      accessToken = await requestGmailSendToken();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail authorization cancelled.';
      setSendBatchError(msg);
      setSendPhase('confirm');
      return;
    }

    let sentCount = 0;
    let failedCount = 0;

    for (let i = 0; i < targets.length; i++) {
      if (cancelSendRef.current) break;
      const student = targets[i];
      const key = student.registerNumberText;
      setSendStatuses((prev) => ({ ...prev, [key]: { state: 'sending' } }));

      const vars = buildStudentVars(student);
      const renderedSubject = renderReminderText(subjectDraft, vars);
      const renderedBody = renderReminderText(templateDraft, vars);

      try {
        await sendPersonalizedGmail({
          to: student.email,
          subject: renderedSubject,
          body: renderedBody,
          accessToken,
        });
        sentCount += 1;
        setSendStatuses((prev) => ({ ...prev, [key]: { state: 'sent' } }));
      } catch (err) {
        failedCount += 1;
        const msg = err instanceof Error ? err.message : 'Failed to send';
        setSendStatuses((prev) => ({ ...prev, [key]: { state: 'failed', error: msg } }));
        if (/authorization expired|missing/i.test(msg)) {
          setSendBatchError(msg);
          break;
        }
      }

      if (i < targets.length - 1 && !cancelSendRef.current) {
        await new Promise((r) => window.setTimeout(r, 250));
      }
    }

    setSendPhase('done');
    if (failedCount === 0 && !cancelSendRef.current) {
      onNotify('ok', `Sent ${sentCount} personalized reminder email(s) from ${adminEmail || 'your Gmail'}.`);
    } else if (cancelSendRef.current) {
      onNotify('err', `Stopped after sending ${sentCount} email(s). Remaining students were skipped.`);
    } else {
      onNotify('err', `Sent ${sentCount}, failed ${failedCount}. You can retry failed emails below.`);
    }
  };

  const sendSummary = useMemo(() => {
    let sent = 0;
    let failed = 0;
    let sending = 0;
    const failedTargets: PendingStudentEntry[] = [];
    for (const t of sendTargets) {
      const st = sendStatuses[t.registerNumberText]?.state;
      if (st === 'sent') sent += 1;
      else if (st === 'failed') {
        failed += 1;
        failedTargets.push(t);
      } else if (st === 'sending') sending += 1;
    }
    const processed = sent + failed;
    return {
      sent,
      failed,
      sending,
      processed,
      total: sendTargets.length,
      failedTargets,
    };
  }, [sendTargets, sendStatuses]);

  return (
    <div key="tab-pending" className="animate-panel-swap space-y-6">
      {/* Header & Semester Tabs */}
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="px-4 pt-3 bg-[var(--color-canvas)]/50">
          <SlidingTabs<SemesterCode | 'ALL'>
            variant="underline"
            ariaLabel="Filter pending students by semester"
            value={semesterFilter}
            onChange={onChangeSemester}
            items={[
              { id: 'ALL', label: 'All (I–X)' },
              ...SEMESTER_OPTIONS.map((sem) => ({ id: sem, label: `Sem ${sem}` })),
            ]}
          />
        </div>

        <div className="p-5 border-t border-[var(--color-line)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
              Pending students ({filtered.length})
            </h2>
            <p className="text-xs text-[var(--color-ink-secondary)]">
              {counts.linked} signed in but not submitted
              <span aria-hidden="true"> · </span>
              {counts.neverSignedIn} not yet signed in
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={filtered.length === 0 || !subjectDraft.trim() || !templateDraft.trim()}
              onClick={() => openGmailConfirmModal(filtered)}
              className="btn-motion btn-gold min-h-[38px] px-3.5 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send via Gmail ({filtered.length})</span>
            </button>

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => void handleCopy('bcc', bccEmailList, `${filtered.length} BCC email address(es)`)}
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'bcc' ? <Check className="h-3.5 w-3.5 text-[var(--color-ok)]" /> : <Mail className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'bcc' ? 'Copied emails' : 'Copy BCC emails'}</span>
            </button>

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => void handleCopy('rollcall', groupRollCall, 'group roll-call message')}
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'rollcall' ? <Check className="h-3.5 w-3.5 text-[var(--color-ok)]" /> : <Users className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'rollcall' ? 'Copied list' : 'Copy group roll-call'}</span>
            </button>

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() =>
                exportPendingStudentsCsv(
                  filtered.map((p) => ({
                    registerNumberText: p.registerNumberText,
                    officialName: p.officialName,
                    email: p.email,
                    status: p.status,
                    semester: p.semester || displaySemester,
                  })),
                  semesterFilter === 'ALL' ? 'all_semesters' : `sem_${semesterFilter}`
                )
              }
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </section>

      {/* Reminder Composer */}
      <section className="luxury-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
              Holiday reminder composer
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Personalize once, then send directly from your Gmail or copy for individual classmates — no website links included.
            </p>
          </div>

          <SlidingTabs<ReminderTemplateId>
            ariaLabel="Select reminder template"
            value={templateId}
            onChange={selectTemplate}
            items={[
              { id: 'gentle', label: 'Friendly' },
              { id: 'linked', label: 'Signed in' },
              { id: 'final', label: 'Deadline push' },
            ]}
          />
        </div>

        {linkWarning && (
          <div className="rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-2.5 text-xs text-[var(--color-warn)] flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              {linkWarning}. Consider removing any website URL or portal name to keep emails strictly personal.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <div className="space-y-1">
              <label htmlFor="reminder-subject-box" className="text-xs font-medium text-[var(--color-ink-secondary)]">
                Email subject
              </label>
              <input
                id="reminder-subject-box"
                type="text"
                value={subjectDraft}
                onChange={(e) => setSubjectDraft(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="reminder-template-box" className="text-xs font-medium text-[var(--color-ink-secondary)]">
                Message body
              </label>
              <textarea
                id="reminder-template-box"
                rows={5}
                value={templateDraft}
                onChange={(e) => setTemplateDraft(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-canvas)] p-3 text-xs text-[var(--color-ink)] leading-relaxed"
              />
            </div>
            <p className="text-[11px] font-mono text-[var(--color-ink-muted)]">
              Placeholders: {'{{name}}'} · {'{{regNo}}'} · {'{{email}}'} · {'{{semester}}'} · {'{{deadlineClause}}'}
            </p>
          </div>

          <div className="space-y-2 flex flex-col">
            <span className="text-xs font-medium text-[var(--color-ink-secondary)]">
              Preview {sampleStudent ? `(${sampleStudent.officialName})` : '(sample)'}
            </span>
            <div className="flex-1 rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70 p-3.5 text-xs text-[var(--color-ink-secondary)] leading-relaxed space-y-2">
              <p className="font-semibold text-[var(--color-ink)] border-b border-[var(--color-line)] pb-2">
                Subject: {liveSubjectPreview}
              </p>
              <div className="whitespace-pre-wrap">{livePreview}</div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('preview', `${liveSubjectPreview}\n\n${livePreview}`, 'preview reminder text')}
                className="btn-motion px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'preview' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedKey === 'preview' ? 'Copied' : 'Copy preview'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Pending Table */}
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="p-4 border-b border-[var(--color-line)] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-4 w-4 text-[var(--color-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search name, register no, email…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[38px] pl-9 pr-3 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-sm text-[var(--color-ink)]"
            />
          </div>

          <SlidingTabs<PendingFilter>
            ariaLabel="Filter pending sign-in state"
            value={subFilter}
            onChange={setSubFilter}
            items={[
              { id: 'all', label: `All (${counts.all})` },
              { id: 'linked', label: `Signed in (${counts.linked})` },
              { id: 'never_signed_in', label: `Unlinked (${counts.neverSignedIn})` },
            ]}
          />
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 rounded-lg skeleton-obsidian" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <p className="text-sm font-semibold text-[var(--color-ink)]">
              {pendingStudents.length === 0 ? 'Everyone has submitted' : 'No matching pending classmates'}
            </p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {pendingStudents.length === 0
                ? 'All active students in this semester view have committed their marksheets.'
                : 'Try clearing your search text or switching the sign-in filter.'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-[var(--color-line)]">
              {filtered.map((p) => {
                const msg = renderReminderText(templateDraft, buildStudentVars(p));
                const sentState = sendStatuses[p.registerNumberText]?.state;
                return (
                  <div key={p.registerNumberText} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenStudent(p)}
                        className="text-left min-w-0 cursor-pointer"
                      >
                        <p className="text-sm font-semibold text-[var(--color-ink)] truncate">{p.officialName}</p>
                        <p className="font-mono text-[11px] tabular-nums text-[var(--color-ink-muted)]">
                          {p.registerNumberText}
                        </p>
                      </button>
                      <span
                        className={`text-[11px] font-mono font-semibold whitespace-nowrap ${
                          sentState === 'sent'
                            ? 'text-[var(--color-ok)]'
                            : p.status === 'LINKED_NOT_SUBMITTED'
                              ? 'text-[var(--color-warn)]'
                              : 'text-[var(--color-ink-muted)]'
                        }`}
                      >
                        {sentState === 'sent'
                          ? 'Emailed'
                          : p.status === 'LINKED_NOT_SUBMITTED'
                            ? 'Signed in'
                            : 'Unlinked'}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--color-ink-secondary)] break-all">{p.email}</p>
                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      <button
                        type="button"
                        onClick={() => openGmailConfirmModal([p])}
                        className="btn-motion px-3 py-1.5 text-xs border border-[var(--color-accent-border)] text-[var(--color-accent)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="h-3 w-3" />
                        <span>Send</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`em-${p.registerNumberText}`, p.email, `${p.officialName}'s email`)}
                        className="btn-motion px-3 py-1.5 text-xs border border-[var(--color-line-strong)] rounded-lg text-[var(--color-ink)] cursor-pointer"
                      >
                        {copiedKey === `em-${p.registerNumberText}` ? 'Copied email' : 'Copy email'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`msg-${p.registerNumberText}`, msg, `reminder for ${p.officialName}`)}
                        className="btn-motion px-3 py-1.5 text-xs border border-[var(--color-line-strong)] text-[var(--color-ink-secondary)] rounded-lg cursor-pointer"
                      >
                        {copiedKey === `msg-${p.registerNumberText}` ? 'Copied msg' : 'Copy reminder'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-xs text-[var(--color-ink-muted)]">
                    <th className="px-4 py-3 font-medium">Register No.</th>
                    <th className="px-4 py-3 font-medium">Official Name</th>
                    <th className="px-4 py-3 font-medium">College Email</th>
                    <th className="px-4 py-3 font-medium">Sign-In Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {filtered.map((p) => {
                    const msg = renderReminderText(templateDraft, buildStudentVars(p));
                    const sentState = sendStatuses[p.registerNumberText]?.state;
                    return (
                      <tr key={p.registerNumberText} className="row-motion hover:bg-[var(--color-surface-subtle)]/70">
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[var(--color-ink)] whitespace-nowrap">
                          {p.registerNumberText}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-[var(--color-ink)] whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenStudent(p)}
                            className="hover:text-[var(--color-accent)] transition-colors cursor-pointer text-left"
                          >
                            {p.officialName}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[var(--color-ink-secondary)] whitespace-nowrap">
                          {p.email}
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          <span
                            className={
                              sentState === 'sent'
                                ? 'text-[var(--color-ok)] font-semibold'
                                : p.status === 'LINKED_NOT_SUBMITTED'
                                  ? 'text-[var(--color-warn)] font-semibold'
                                  : 'text-[var(--color-ink-muted)]'
                            }
                          >
                            {sentState === 'sent'
                              ? 'Reminder sent'
                              : p.status === 'LINKED_NOT_SUBMITTED'
                                ? 'Signed in · not submitted'
                                : 'Never signed in'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openGmailConfirmModal([p])}
                              className="btn-motion px-2.5 py-1 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Send className="h-3 w-3" />
                              <span>Send</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(`em-${p.registerNumberText}`, p.email, `${p.officialName}'s email`)}
                              className="btn-motion px-2.5 py-1 text-xs font-medium text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] border border-[var(--color-line-strong)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === `em-${p.registerNumberText}` ? (
                                <Check className="h-3 w-3 text-[var(--color-ok)]" />
                              ) : (
                                <Mail className="h-3 w-3" />
                              )}
                              <span>{copiedKey === `em-${p.registerNumberText}` ? 'Copied' : 'Email'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(`msg-${p.registerNumberText}`, msg, `reminder for ${p.officialName}`)}
                              className="btn-motion px-2.5 py-1 text-xs font-medium text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] border border-[var(--color-line-strong)] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === `msg-${p.registerNumberText}` ? (
                                <Check className="h-3 w-3 text-[var(--color-ok)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{copiedKey === `msg-${p.registerNumberText}` ? 'Copied' : 'Text'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Gmail Confirmation & Sequential Progress Modal */}
      <AnimatePresence>
        {showSendModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={LUXURY_SPRING}
              className="luxury-card w-full max-w-xl rounded-2xl p-6 space-y-5 max-h-[90vh] flex flex-col"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="font-display text-xl font-semibold text-[var(--color-ink)]">
                    {sendPhase === 'confirm'
                      ? `Send ${sendTargets.length} personalized email(s)?`
                      : sendPhase === 'sending'
                        ? `Sending reminders (${sendSummary.processed}/${sendSummary.total})…`
                        : 'Email batch complete'}
                  </h3>
                  <p className="text-xs text-[var(--color-ink-secondary)]">
                    From <span className="font-mono text-[var(--color-accent)]">{adminEmail || 'your connected Gmail'}</span>
                    {' · '}Each classmate receives their own name &amp; register number.
                  </p>
                </div>
                {sendPhase !== 'sending' && (
                  <button
                    type="button"
                    aria-label="Close Gmail modal"
                    onClick={() => setShowSendModal(false)}
                    className="p-1.5 rounded-lg text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:bg-white/5 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {sendBatchError && (
                <div className="rounded-xl border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] px-4 py-2.5 text-xs text-[var(--color-bad)]">
                  {sendBatchError}
                </div>
              )}

              {sendPhase === 'confirm' ? (
                <>
                  {linkWarning && (
                    <div className="rounded-xl border border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-2.5 text-xs text-[var(--color-warn)] flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{linkWarning}. Double-check before sending.</span>
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/80 p-4 space-y-2 text-xs overflow-y-auto max-h-64">
                    <p className="font-mono text-[11px] text-[var(--color-ink-muted)]">
                      Sample preview ({sendTargets[0]?.officialName} · {sendTargets[0]?.email})
                    </p>
                    <p className="font-semibold text-[var(--color-ink)]">
                      Subject: {renderReminderText(subjectDraft, buildStudentVars(sendTargets[0] || null))}
                    </p>
                    <p className="text-[var(--color-ink-secondary)] leading-relaxed whitespace-pre-wrap pt-1 border-t border-[var(--color-line)]">
                      {renderReminderText(templateDraft, buildStudentVars(sendTargets[0] || null))}
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowSendModal(false)}
                      className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink-secondary)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void executeBatchSend(sendTargets)}
                      className="btn-motion btn-gold px-4 py-2 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Connect Gmail &amp; Send ({sendTargets.length})</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                      <span className="text-[var(--color-ok)]">{sendSummary.sent} sent</span>
                      {sendSummary.failed > 0 && (
                        <span className="text-[var(--color-bad)]">{sendSummary.failed} failed</span>
                      )}
                      <span className="text-[var(--color-ink-muted)]">
                        {sendSummary.processed} / {sendSummary.total}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[var(--color-surface-subtle)] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          sendSummary.failed > 0 ? 'bg-[var(--color-warn)]' : 'bg-[var(--color-ok)]'
                        }`}
                        style={{
                          width: `${sendSummary.total > 0 ? (sendSummary.processed / sendSummary.total) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--color-line)] overflow-y-auto flex-1 max-h-64 rounded-xl border border-[var(--color-line)] bg-[var(--color-canvas)]/70">
                    {sendTargets.map((t) => {
                      const entry = sendStatuses[t.registerNumberText] || { state: 'pending' };
                      return (
                        <div key={t.registerNumberText} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--color-ink)] truncate">{t.officialName}</p>
                            <p className="font-mono text-[11px] text-[var(--color-ink-muted)] truncate">{t.email}</p>
                            {entry.error && (
                              <p className="text-[11px] text-[var(--color-bad)] mt-0.5">{entry.error}</p>
                            )}
                          </div>
                          <span className="shrink-0 inline-flex items-center gap-1 font-mono text-[11px]">
                            {entry.state === 'sending' && (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" />
                                <span className="text-[var(--color-accent)]">Sending</span>
                              </>
                            )}
                            {entry.state === 'sent' && (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-ok)]" />
                                <span className="text-[var(--color-ok)]">Sent</span>
                              </>
                            )}
                            {entry.state === 'failed' && (
                              <span className="text-[var(--color-bad)]">Failed</span>
                            )}
                            {entry.state === 'pending' && (
                              <span className="text-[var(--color-ink-muted)]">Queued</span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    {sendPhase === 'sending' ? (
                      <button
                        type="button"
                        onClick={() => {
                          cancelSendRef.current = true;
                        }}
                        className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-bad)] border border-[var(--color-bad-border)] rounded-xl cursor-pointer"
                      >
                        Stop remaining
                      </button>
                    ) : (
                      <>
                        {sendSummary.failedTargets.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void executeBatchSend(sendSummary.failedTargets)}
                            className="btn-motion px-4 py-2 text-xs font-semibold text-[var(--color-accent)] border border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Retry failed ({sendSummary.failedTargets.length})</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowSendModal(false)}
                          className="btn-motion btn-gold px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer"
                        >
                          Done
                        </button>
                      </>
                    )}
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

