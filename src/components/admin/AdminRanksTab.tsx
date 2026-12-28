import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Award,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Printer,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { SEMESTER_OPTIONS } from '../../data/specConstants';
import {
  computeClassRanks,
  exportRanksCsv,
  RankMode,
  RankReleaseScope,
  serializeRankChunks,
} from '../../lib/rankService';
import { updateConfigSetting } from '../../lib/firestoreService';
import {
  ConfigRecord,
  DerivedFinalResultRow,
  SemesterCode,
} from '../../types/domain';
import { LUXURY_SPRING, SlidingTabs } from '../MotionPrimitives';

interface Props {
  loading: boolean;
  isSuperAdmin: boolean;
  adminUid: string;
  activeSemester: SemesterCode;
  semesterFilter: SemesterCode | 'ALL';
  onChangeSemester: (next: SemesterCode | 'ALL') => void;
  derivedRows: DerivedFinalResultRow[];
  allDerivedRows: DerivedFinalResultRow[];
  configs: ConfigRecord[];
  onOpenStudent: (row: DerivedFinalResultRow) => void;
  onPrintClassReport: () => void;
  onRefresh: () => Promise<void>;
  onConfigUpdated: () => Promise<void>;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function AdminRanksTab({
  loading,
  isSuperAdmin,
  adminUid,
  activeSemester,
  semesterFilter,
  onChangeSemester,
  derivedRows,
  allDerivedRows,
  configs,
  onOpenStudent,
  onPrintClassReport,
  onRefresh,
  onConfigUpdated,
  onNotify,
}: Props) {
  const [mode, setMode] = useState<RankMode>('GPA');
  const [showReleaseModal, setShowReleaseModal] = useState<boolean>(false);
  const [releaseScope, setReleaseScope] = useState<RankReleaseScope>('BOTH');
  const [busy, setBusy] = useState<boolean>(false);

  const targetSemester = semesterFilter === 'ALL' ? activeSemester : semesterFilter;

  const gpaRanks = useMemo(() => computeClassRanks(derivedRows, 'GPA'), [derivedRows]);
  const cgpaRanks = useMemo(() => computeClassRanks(allDerivedRows, 'CGPA'), [allDerivedRows]);

  const activeResult = mode === 'GPA' ? gpaRanks : cgpaRanks;

  const cfgMap = useMemo(() => new Map(configs.map((c) => [c.key, c.value])), [configs]);
  const isReleased = cfgMap.get('RANKS_RELEASED') === 'TRUE';
  const releasedScope = (cfgMap.get('RANKS_RELEASED_SCOPE') || 'BOTH').toUpperCase();
  const releasedSemester = (cfgMap.get('RANKS_RELEASED_SEMESTER') || activeSemester).toUpperCase();

  const handlePublishRanks = async () => {
    setBusy(true);
    try {
      const gpaChunks = serializeRankChunks(gpaRanks.ranked);
      const cgpaChunks = serializeRankChunks(cgpaRanks.ranked);

      const gpaMeta = `${gpaRanks.rankedCount}|${gpaRanks.topScore !== null ? gpaRanks.topScore.toFixed(2) : '—'}|${gpaRanks.averageScore !== null ? gpaRanks.averageScore.toFixed(2) : '—'}`;
      const cgpaMeta = `${cgpaRanks.rankedCount}|${cgpaRanks.topScore !== null ? cgpaRanks.topScore.toFixed(2) : '—'}|${cgpaRanks.averageScore !== null ? cgpaRanks.averageScore.toFixed(2) : '—'}`;

      if (releaseScope === 'BOTH' || releaseScope === 'GPA') {
        await updateConfigSetting(
          'RANKS_GPA_META',
          gpaMeta,
          'Aggregate Semester GPA rank metadata (count|top|avg).',
          adminUid
        );
        // Write current chunks and blank any stale leftover chunks
        const existingGpaChunks = configs
          .filter((c) => c.key.startsWith('RANKS_GPA_') && /^\d+$/.test(c.key.slice('RANKS_GPA_'.length)))
          .map((c) => Number(c.key.slice('RANKS_GPA_'.length)));
        const maxGpaIdx = Math.max(gpaChunks.length, ...existingGpaChunks, 0);
        for (let i = 1; i <= maxGpaIdx; i++) {
          await updateConfigSetting(
            `RANKS_GPA_${i}`,
            gpaChunks[i - 1] || '',
            `Published personal GPA ranks chunk ${i} (privacy-safe).`,
            adminUid
          );
        }
      }

      if (releaseScope === 'BOTH' || releaseScope === 'CGPA') {
        await updateConfigSetting(
          'RANKS_CGPA_META',
          cgpaMeta,
          'Aggregate overall CGPA rank metadata (count|top|avg).',
          adminUid
        );
        const existingCgpaChunks = configs
          .filter((c) => c.key.startsWith('RANKS_CGPA_') && /^\d+$/.test(c.key.slice('RANKS_CGPA_'.length)))
          .map((c) => Number(c.key.slice('RANKS_CGPA_'.length)));
        const maxCgpaIdx = Math.max(cgpaChunks.length, ...existingCgpaChunks, 0);
        for (let i = 1; i <= maxCgpaIdx; i++) {
          await updateConfigSetting(
            `RANKS_CGPA_${i}`,
            cgpaChunks[i - 1] || '',
            `Published personal CGPA ranks chunk ${i} (privacy-safe).`,
            adminUid
          );
        }
      }

      await updateConfigSetting(
        'RANKS_RELEASED_SCOPE',
        releaseScope,
        'Scope of released personal ranks: BOTH, GPA, or CGPA.',
        adminUid
      );
      await updateConfigSetting(
        'RANKS_RELEASED_SEMESTER',
        targetSemester,
        'Semester label associated with released GPA ranks.',
        adminUid
      );
      await updateConfigSetting(
        'RANKS_RELEASED',
        'TRUE',
        'Toggle personal rank visibility for signed-in students.',
        adminUid
      );

      setShowReleaseModal(false);
      onNotify(
        'ok',
        `Released ${releaseScope === 'BOTH' ? 'Semester GPA & Overall CGPA' : releaseScope} ranks! Each student sees only their own rank.`
      );
      await onRefresh();
      await onConfigUpdated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to publish ranks.');
    } finally {
      setBusy(false);
    }
  };

  const handleHideRanks = async () => {
    setBusy(true);
    try {
      await updateConfigSetting(
        'RANKS_RELEASED',
        'FALSE',
        'Toggle personal rank visibility for signed-in students.',
        adminUid
      );
      onNotify('ok', 'Class ranks are now hidden from students.');
      await onRefresh();
      await onConfigUpdated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to hide ranks.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div key="tab-ranks" className="animate-panel-swap space-y-6">
      {/* Header & Release Controls */}
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="px-4 pt-3 bg-[var(--color-canvas)]/50">
          <SlidingTabs<SemesterCode | 'ALL'>
            variant="underline"
            ariaLabel="Filter ranks by semester"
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
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
                Class Ranking &amp; Release
              </h2>
              <span
                className={`text-[11px] font-mono font-semibold uppercase ${
                  isReleased ? 'text-[var(--color-ok)]' : 'text-[var(--color-ink-muted)]'
                }`}
              >
                {isReleased ? `· Released (${releasedScope} · Sem ${releasedSemester})` : '· Private (Admin only)'}
              </span>
            </div>
            <p className="text-xs text-[var(--color-ink-secondary)]">
              Competition ranking (1, 1, 3). Students with NA, NR, PENDING, or missing submissions appear safely below as unranked.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => exportRanksCsv(activeResult, mode === 'GPA' ? `Sem_${targetSemester}` : 'Overall')}
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={onPrintClassReport}
              className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print report</span>
            </button>

            {isSuperAdmin && isReleased && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleHideRanks()}
                className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-bad)] bg-[var(--color-bad-soft)] border border-[var(--color-bad-border)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>Hide ranks</span>
              </button>
            )}

            {isSuperAdmin && (
              <button
                type="button"
                disabled={busy || (gpaRanks.rankedCount === 0 && cgpaRanks.rankedCount === 0)}
                onClick={() => setShowReleaseModal(true)}
                className="btn-motion btn-gold min-h-[38px] px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{isReleased ? 'Update released ranks' : 'Release ranks to students'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="px-5 pb-4 flex flex-wrap items-center justify-between gap-3">
          <SlidingTabs<RankMode>
            ariaLabel="Switch ranking mode"
            value={mode}
            onChange={setMode}
            items={[
              { id: 'GPA', label: `Semester ${targetSemester} GPA (${gpaRanks.rankedCount})` },
              { id: 'CGPA', label: `Overall CGPA (${cgpaRanks.rankedCount})` },
            ]}
          />
          <p className="text-[11px] font-mono text-[var(--color-ink-muted)]">
            {activeResult.notSubmittedCount === 0 && activeResult.pendingResultCount === 0
              ? 'All active students ranked'
              : `${activeResult.pendingResultCount} pending result · ${activeResult.notSubmittedCount} not submitted`}
          </p>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="luxury-card rounded-2xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] overflow-hidden">
        {[
          { label: 'Ranked', value: activeResult.rankedCount, color: 'text-[var(--color-ok)]' },
          { label: 'Pending (NA/NR)', value: activeResult.pendingResultCount, color: 'text-[var(--color-warn)]' },
          { label: 'Not submitted', value: activeResult.notSubmittedCount, color: 'text-[var(--color-ink-secondary)]' },
          { label: mode === 'GPA' ? 'Top GPA' : 'Top CGPA', value: activeResult.topScore !== null ? activeResult.topScore.toFixed(2) : '—', color: 'text-[var(--color-accent)]' },
          { label: 'Class average', value: activeResult.averageScore !== null ? activeResult.averageScore.toFixed(2) : '—', color: 'text-[var(--color-ink)]' },
        ].map((kpi) => (
          <div key={kpi.label} className="px-5 py-4 space-y-1">
            <p className="text-xs font-medium text-[var(--color-ink-muted)]">{kpi.label}</p>
            <p className={`font-display text-3xl font-semibold tabular-nums ${kpi.color}`}>
              {loading ? <span className="inline-block h-7 w-12 rounded skeleton-obsidian" /> : kpi.value}
            </p>
          </div>
        ))}
      </section>

      {/* Ranked Table */}
      <section className="luxury-card rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-[var(--color-line)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[var(--color-accent)]" />
            <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
              {mode === 'GPA' ? `Semester ${targetSemester} GPA Standings` : 'Overall CGPA Standings'}
            </h3>
          </div>
          <span className="font-mono text-xs tabular-nums text-[var(--color-ink-muted)]">
            {activeResult.rankedCount} ranked
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 rounded-lg skeleton-obsidian" />
            ))}
          </div>
        ) : activeResult.ranked.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <Award className="h-6 w-6 text-[var(--color-ink-muted)] mx-auto" />
            <p className="text-sm font-semibold text-[var(--color-ink)]">No numeric {mode} scores yet</p>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Rankings populate automatically as students submit verified numeric {mode} entries.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/70 text-xs text-[var(--color-ink-muted)]">
                  <th className="px-4 py-3 font-medium w-24">Rank</th>
                  <th className="px-4 py-3 font-medium">Register No.</th>
                  <th className="px-4 py-3 font-medium">Student Name</th>
                  <th className="px-4 py-3 font-medium">Sem</th>
                  <th className="px-4 py-3 font-medium text-right">{mode === 'GPA' ? 'Sem GPA' : 'CGPA'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {activeResult.ranked.map((entry) => {
                  const isTop3 = entry.rank !== null && entry.rank <= 3;
                  return (
                    <tr
                      key={`${mode}-${entry.registerNumberText}`}
                      onClick={() => onOpenStudent(entry.row)}
                      className="row-motion cursor-pointer hover:bg-[var(--color-surface-subtle)]/70"
                    >
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                        <span
                          className={`font-semibold ${
                            entry.rank === 1
                              ? 'text-[var(--color-accent)]'
                              : isTop3
                                ? 'text-[var(--color-ok)]'
                                : 'text-[var(--color-ink-secondary)]'
                          }`}
                        >
                          #{entry.rank}
                        </span>
                        {entry.isTied && (
                          <span className="ml-1.5 text-[10px] text-[var(--color-ink-muted)]">(tied)</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-[var(--color-ink-secondary)] whitespace-nowrap">
                        {entry.registerNumberText}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[var(--color-ink)] whitespace-nowrap">
                        {entry.officialName}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[var(--color-ink-muted)]">
                        {entry.semester || targetSemester}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums font-semibold text-[var(--color-accent)]">
                        {entry.numericScore?.toFixed(2) ?? entry.rawScore}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Unranked / Pending Section */}
      {activeResult.unranked.length > 0 && (
        <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
          <div className="p-4 border-b border-[var(--color-line)] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Unranked &amp; Pending ({activeResult.unranked.length})
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Students awaiting revaluation results (NA / NR / PENDING) or yet to submit.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/70 text-[var(--color-ink-muted)]">
                  <th className="px-4 py-2.5 font-medium">Register No.</th>
                  <th className="px-4 py-2.5 font-medium">Student Name</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Recorded Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {activeResult.unranked.map((u) => (
                  <tr
                    key={`unranked-${u.registerNumberText}`}
                    onClick={() => onOpenStudent(u.row)}
                    className="row-motion cursor-pointer hover:bg-[var(--color-surface-subtle)]/70"
                  >
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[var(--color-ink-secondary)]">
                      {u.registerNumberText}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">
                      {u.officialName}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <span className={u.status === 'PENDING_RESULT' ? 'text-[var(--color-warn)] font-semibold' : 'text-[var(--color-ink-muted)]'}>
                        {u.status === 'PENDING_RESULT' ? 'Awaiting official result' : 'Not submitted'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right text-[var(--color-ink-secondary)]">
                      {u.rawScore || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Release Confirmation Modal */}
      <AnimatePresence>
        {showReleaseModal && (
          <motion.div
            key="modal-release-ranks"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4"
            onClick={() => setShowReleaseModal(false)}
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
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-[var(--color-ink)]">
                    Release personal ranks to students?
                  </h2>
                  <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed">
                    Each signed-in classmate will see <strong>only their own rank</strong> plus class top and average scores. No classmate names or marks are ever shared.
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <p className="font-medium text-[var(--color-ink-secondary)]">Choose what to release</p>
                <div className="space-y-1.5">
                  {[
                    { id: 'BOTH' as const, label: `Both Semester ${targetSemester} GPA (${gpaRanks.rankedCount}) & Overall CGPA (${cgpaRanks.rankedCount})` },
                    { id: 'GPA' as const, label: `Semester ${targetSemester} GPA ranks only (${gpaRanks.rankedCount} ranked)` },
                    { id: 'CGPA' as const, label: `Overall CGPA ranks only (${cgpaRanks.rankedCount} ranked)` },
                  ].map((opt) => (
                    <label
                      key={opt.id}
                      className={`flex items-center gap-2 rounded-xl border p-3 cursor-pointer ${
                        releaseScope === opt.id
                          ? 'border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-ink)]'
                          : 'border-[var(--color-line)] bg-[var(--color-canvas)]/60 text-[var(--color-ink-secondary)]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="rank-scope"
                        checked={releaseScope === opt.id}
                        onChange={() => setReleaseScope(opt.id)}
                        className="accent-[var(--color-accent)]"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowReleaseModal(false)}
                  className="btn-motion px-4 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface)] border border-[var(--color-line-strong)] rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePublishRanks()}
                  className="btn-motion btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded-xl cursor-pointer"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Publish personal ranks</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
