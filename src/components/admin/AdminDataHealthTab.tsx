import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Upload } from 'lucide-react';
import { DataHealthIssue, HealthSeverity } from '../../lib/adminInsights';
import {
  exportNotesAsJsonFile,
  parseImportedNotesJson,
  StudentAdminNote,
} from '../../lib/adminLocalStore';
import { SlidingTabs } from '../MotionPrimitives';

type SeverityFilter = 'all' | HealthSeverity;

interface Props {
  loading: boolean;
  issues: DataHealthIssue[];
  notesMap: Record<string, StudentAdminNote>;
  onImportNotes: (imported: Record<string, StudentAdminNote>) => void;
  onAction: (issue: DataHealthIssue) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function AdminDataHealthTab({
  loading,
  issues,
  notesMap,
  onImportNotes,
  onAction,
  onNotify,
}: Props) {
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(
    () => ({
      all: issues.length,
      high: issues.filter((i) => i.severity === 'high').length,
      medium: issues.filter((i) => i.severity === 'medium').length,
      info: issues.filter((i) => i.severity === 'info').length,
    }),
    [issues]
  );

  const filtered = useMemo(
    () => (severityFilter === 'all' ? issues : issues.filter((i) => i.severity === severityFilter)),
    [issues, severityFilter]
  );

  const savedNotesCount = useMemo(
    () => Object.values(notesMap).filter((n) => n.note.trim() || n.pdfVerified || n.contacted || n.resolved).length,
    [notesMap]
  );

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseImportedNotesJson(text);
      onImportNotes(parsed);
      onNotify('ok', `Imported ${Object.keys(parsed).length} private student note(s) into this browser.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Could not import notes backup.');
    }
  };

  return (
    <div key="tab-health" className="animate-panel-swap space-y-6">
      {/* KPI Strip */}
      <section className="luxury-card rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] overflow-hidden">
        {[
          { label: 'Total checks flagged', value: counts.all, color: 'text-[var(--color-ink)]' },
          { label: 'High priority', value: counts.high, color: counts.high > 0 ? 'text-[var(--color-bad)]' : 'text-[var(--color-ok)]' },
          { label: 'Needs review', value: counts.medium, color: counts.medium > 0 ? 'text-[var(--color-warn)]' : 'text-[var(--color-ok)]' },
          { label: 'Info notices', value: counts.info, color: 'text-[var(--color-ink-secondary)]' },
        ].map((kpi) => (
          <div key={kpi.label} className="px-5 py-4 space-y-1">
            <p className="text-xs font-medium text-[var(--color-ink-muted)]">{kpi.label}</p>
            <p className={`font-display text-3xl font-semibold tabular-nums ${kpi.color}`}>
              {loading ? <span className="inline-block h-7 w-10 rounded skeleton-obsidian" /> : kpi.value}
            </p>
          </div>
        ))}
      </section>

      {/* Issue List */}
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="p-5 border-b border-[var(--color-line)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
              Data Health &amp; Duplicate Scanner
            </h2>
            <p className="text-xs text-[var(--color-ink-secondary)]">
              Detects duplicate subjects, same-marks extra rows, stuck pending submissions, and GPA/grade anomalies.
            </p>
          </div>

          <SlidingTabs<SeverityFilter>
            ariaLabel="Filter health issue severity"
            value={severityFilter}
            onChange={setSeverityFilter}
            items={[
              { id: 'all', label: `All (${counts.all})` },
              { id: 'high', label: `High (${counts.high})` },
              { id: 'medium', label: `Medium (${counts.medium})` },
              { id: 'info', label: `Info (${counts.info})` },
            ]}
          />
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-lg skeleton-obsidian" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <CheckCircle2 className="h-7 w-7 text-[var(--color-ok)] mx-auto" />
            <p className="text-sm font-semibold text-[var(--color-ink)]">All records look clean</p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              No duplicates, stuck submissions, or GPA/grade anomalies were found in this view.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--color-line)]">
            {filtered.map((issue) => (
              <div
                key={issue.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--color-surface-subtle)]/50 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <AlertTriangle
                      className={`h-3.5 w-3.5 shrink-0 ${
                        issue.severity === 'high'
                          ? 'text-[var(--color-bad)]'
                          : issue.severity === 'medium'
                            ? 'text-[var(--color-warn)]'
                            : 'text-[var(--color-ink-muted)]'
                      }`}
                    />
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase ${
                        issue.severity === 'high'
                          ? 'text-[var(--color-bad)]'
                          : issue.severity === 'medium'
                            ? 'text-[var(--color-warn)]'
                            : 'text-[var(--color-ink-muted)]'
                      }`}
                    >
                      {issue.severity}
                    </span>
                    <span aria-hidden="true" className="text-[var(--color-ink-muted)]">·</span>
                    <span className="font-semibold text-[var(--color-ink)]">{issue.title}</span>
                  </div>
                  <p className="text-xs text-[var(--color-ink-secondary)] pl-5">{issue.detail}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onAction(issue)}
                  className="btn-motion px-3.5 py-2 text-xs font-medium text-[var(--color-accent)] border border-[var(--color-accent-border)] hover:bg-[var(--color-accent-soft)] rounded-xl whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                >
                  {issue.actionLabel}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Private Local Admin Notes Backup */}
      <section className="luxury-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-[var(--color-ink)]">
            Private admin notes backup ({savedNotesCount} saved on this browser)
          </h3>
          <p className="text-xs text-[var(--color-ink-secondary)]">
            Follow-up checkboxes and notes stay private in your browser (never shared with students). Export a JSON backup anytime to move them to another device.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="btn-motion px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import JSON</span>
          </button>
          <button
            type="button"
            disabled={savedNotesCount === 0}
            onClick={() => exportNotesAsJsonFile(notesMap)}
            className="btn-motion btn-gold px-3.5 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </button>
        </div>
      </section>
    </div>
  );
}
