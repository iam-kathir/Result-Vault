import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, ChevronDown, ChevronRight, Printer, TrendingUp } from 'lucide-react';
import { SEMESTER_OPTIONS } from '../../data/specConstants';
import { ClassAnalyticsSummary, GpaBand } from '../../lib/adminAnalytics';
import { computeCrossSemesterProgress, SubjectAnalyticsRow } from '../../lib/adminInsights';
import { DerivedFinalResultRow, SemesterCode } from '../../types/domain';
import { LUXURY_EASE, SlidingTabs } from '../MotionPrimitives';

type AnalyticsSubView = 'overview' | 'subjects' | 'cross_sem';
type SubjectSortKey = 'code' | 'entries' | 'passPct' | 'avgGp' | 'uCount' | 'nonGradeCount';

interface Props {
  loading: boolean;
  semesterFilter: SemesterCode | 'ALL';
  onChangeSemester: (next: SemesterCode | 'ALL') => void;
  analytics: ClassAnalyticsSummary;
  subjectAnalytics: SubjectAnalyticsRow[];
  crossSemester: ReturnType<typeof computeCrossSemesterProgress>;
  onSelectGpaBand: (bandId: GpaBand['id']) => void;
  onOpenStudent: (row: DerivedFinalResultRow) => void;
  onPrintClassReport: () => void;
  onJumpToPending: () => void;
}

export function AdminAnalyticsTab({
  loading,
  semesterFilter,
  onChangeSemester,
  analytics,
  subjectAnalytics,
  crossSemester,
  onSelectGpaBand,
  onOpenStudent,
  onPrintClassReport,
  onJumpToPending,
}: Props) {
  const [subView, setSubView] = useState<AnalyticsSubView>('overview');
  const [hoveredBand, setHoveredBand] = useState<string | null>(null);
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null);
  const [subjectSortKey, setSubjectSortKey] = useState<SubjectSortKey>('uCount');
  const [subjectSortDir, setSubjectSortDir] = useState<'asc' | 'desc'>('desc');
  const [expandedCourseCode, setExpandedCourseCode] = useState<string | null>(null);

  const sortedSubjects = useMemo(() => {
    const mult = subjectSortDir === 'asc' ? 1 : -1;
    return [...subjectAnalytics].sort((a, b) => {
      if (subjectSortKey === 'code') return a.courseCode.localeCompare(b.courseCode) * mult;
      if (subjectSortKey === 'entries') return (a.entries - b.entries) * mult;
      if (subjectSortKey === 'passPct') return (a.passPct - b.passPct) * mult;
      if (subjectSortKey === 'avgGp') {
        const ga = a.avgGp ?? -1;
        const gb = b.avgGp ?? -1;
        return (ga - gb) * mult;
      }
      if (subjectSortKey === 'nonGradeCount') return (a.nonGradeCount - b.nonGradeCount) * mult;
      return (a.uCount - b.uCount) * mult || a.passPct - b.passPct;
    });
  }, [subjectAnalytics, subjectSortKey, subjectSortDir]);

  const toggleSubjectSort = (key: SubjectSortKey) => {
    if (subjectSortKey === key) {
      setSubjectSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSubjectSortKey(key);
      setSubjectSortDir(key === 'code' || key === 'passPct' ? 'asc' : 'desc');
    }
  };

  const renderSubjectSortIcon = (key: SubjectSortKey) => {
    if (subjectSortKey !== key) return <ArrowUpDown className="h-3 w-3 opacity-45 shrink-0" />;
    return subjectSortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-[var(--color-accent)] shrink-0" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[var(--color-accent)] shrink-0" />
    );
  };

  const maxBandCount = useMemo(
    () => Math.max(1, ...analytics.gpaBands.map((b) => b.count)),
    [analytics.gpaBands]
  );

  const maxGradeCount = useMemo(
    () => Math.max(1, ...analytics.gradeDistribution.map((g) => g.count)),
    [analytics.gradeDistribution]
  );

  const timelineChart = useMemo(() => {
    const pts = analytics.timeline;
    const width = 620;
    const height = 210;
    const padL = 36;
    const padR = 16;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxCum = Math.max(1, analytics.expectedActive, ...pts.map((p) => p.cumulativeCount));
    const maxDaily = Math.max(1, ...pts.map((p) => p.dailyCount));

    const coords = pts.map((p, idx) => {
      const x = pts.length === 1 ? padL + plotW / 2 : padL + (idx / (pts.length - 1)) * plotW;
      const yCum = padT + plotH - (p.cumulativeCount / maxCum) * plotH;
      const barH = (p.dailyCount / maxDaily) * (plotH * 0.42);
      return { ...p, x, yCum, barH, barY: padT + plotH - barH };
    });

    const linePath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yCum.toFixed(1)}`)
      .join(' ');
    const areaPath =
      coords.length > 0
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : '';

    const yTicks = [0, 0.5, 1].map((ratio) => ({
      val: Math.round(maxCum * ratio),
      y: padT + plotH - ratio * plotH,
    }));

    return { width, height, padL, padR, padT, padB, plotW, plotH, coords, linePath, areaPath, yTicks };
  }, [analytics.timeline, analytics.expectedActive]);

  const activePoint =
    hoveredPointIdx !== null && timelineChart.coords[hoveredPointIdx]
      ? timelineChart.coords[hoveredPointIdx]
      : timelineChart.coords[timelineChart.coords.length - 1] || null;

  const submittedWidth = analytics.expectedActive > 0 ? (analytics.submittedActive / analytics.expectedActive) * 100 : 0;
  const pendingWidth = analytics.expectedActive > 0 ? (analytics.pendingReviewActive / analytics.expectedActive) * 100 : 0;

  return (
    <div key="tab-analytics" className="animate-panel-swap space-y-6">
      {/* Scope Header Bar */}
      <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-hidden">
        <div className="px-4 pt-3 bg-[var(--color-canvas)]/50">
          <SlidingTabs<SemesterCode | 'ALL'>
            variant="underline"
            ariaLabel="Filter analytics by semester"
            value={semesterFilter}
            onChange={onChangeSemester}
            items={[
              { id: 'ALL', label: 'All (I–X)' },
              ...SEMESTER_OPTIONS.map((sem) => ({ id: sem, label: `Sem ${sem}` })),
            ]}
          />
        </div>

        <div className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 border-t border-[var(--color-line)]">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-[var(--color-ink)]">
              {semesterFilter === 'ALL' ? 'Class Performance & Progress' : `Semester ${semesterFilter} Performance`}
            </h2>
            <p className="text-xs text-[var(--color-ink-secondary)]">
              {analytics.submittedActive} of {analytics.expectedActive} submitted
              <span aria-hidden="true"> · </span>
              {analytics.revisedStudents} revised
              <span aria-hidden="true"> · </span>
              {analytics.correctedStudents} OCR edited
              <span aria-hidden="true"> · </span>
              {analytics.uGradeStudents} with U grade
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {analytics.notSubmittedActive > 0 && (
              <button
                type="button"
                onClick={onJumpToPending}
                className="btn-motion min-h-[38px] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] hover:border-[var(--color-accent-border)] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <span>View {analytics.notSubmittedActive} pending</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onPrintClassReport}
              className="btn-motion btn-gold min-h-[38px] px-4 py-2 text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print class report</span>
            </button>
          </div>
        </div>

        {/* Completion Progress Strip */}
        <div className="px-5 pb-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="text-[var(--color-ink-secondary)]">Completion progress</span>
            <span className="text-[var(--color-accent)] font-semibold">
              {analytics.completionPct.toFixed(1)}%
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-[var(--color-canvas)] border border-[var(--color-line)] overflow-hidden flex">
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.55, ease: LUXURY_EASE }}
              style={{ width: `${submittedWidth}%`, transformOrigin: 'left' }}
              className="h-full bg-[var(--color-ok)]"
              title={`Submitted: ${analytics.submittedActive}`}
            />
            {pendingWidth > 0 && (
              <div
                style={{ width: `${pendingWidth}%` }}
                className="h-full bg-[var(--color-warn)]"
                title={`Pending review: ${analytics.pendingReviewActive}`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[var(--color-ink-muted)]">
              <span className="text-[var(--color-ok)]">Submitted: {analytics.submittedActive}</span>
              {analytics.pendingReviewActive > 0 && (
                <span className="text-[var(--color-warn)]">In review: {analytics.pendingReviewActive}</span>
              )}
              <span>Not submitted: {analytics.notSubmittedActive}</span>
            </div>
            <SlidingTabs<AnalyticsSubView>
              ariaLabel="Switch analytics view"
              value={subView}
              onChange={setSubView}
              items={[
                { id: 'overview', label: 'Overview' },
                { id: 'subjects', label: `Subjects & Backlogs (${subjectAnalytics.length})` },
                { id: 'cross_sem', label: `Cross-Semester (${crossSemester.activeSemesters.length})` },
              ]}
            />
          </div>
        </div>
      </section>

      {subView === 'overview' && (
        <>

      {/* Academic Metric Strip */}
      <section className="luxury-card rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] overflow-hidden">
        {[
          {
            label: 'Average GPA',
            value: analytics.averageGpa !== null ? analytics.averageGpa.toFixed(2) : '—',
            sub: `${analytics.gpaCount} scored entries`,
          },
          {
            label: 'Median GPA',
            value: analytics.medianGpa !== null ? analytics.medianGpa.toFixed(2) : '—',
            sub: analytics.lowestGpa !== null ? `Low ${analytics.lowestGpa.toFixed(2)}` : 'No GPA data',
          },
          {
            label: 'Highest GPA',
            value: analytics.highestGpa !== null ? analytics.highestGpa.toFixed(2) : '—',
            sub: analytics.topPerformers[0]
              ? analytics.topPerformers[0].row.roster.officialName.split(' ')[0]
              : 'Awaiting entries',
          },
          {
            label: 'Average CGPA',
            value: analytics.averageCgpa !== null ? analytics.averageCgpa.toFixed(2) : '—',
            sub: 'Cumulative across submissions',
          },
        ].map((item) => (
          <div key={item.label} className="px-5 py-4 space-y-1">
            <p className="text-xs font-medium text-[var(--color-ink-muted)]">{item.label}</p>
            <p className="font-display text-3xl font-semibold tabular-nums text-[var(--color-ink)]">
              {loading ? <span className="inline-block h-7 w-16 rounded skeleton-obsidian" /> : item.value}
            </p>
            <p className="text-xs text-[var(--color-ink-secondary)] truncate">{item.sub}</p>
          </div>
        ))}
      </section>

      {/* Charts Row: GPA Distribution & Submission Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* GPA Distribution Bands */}
        <section className="luxury-card rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                GPA distribution bands
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Click any band to inspect matching classmates in Final Results.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[var(--color-ink-muted)] whitespace-nowrap">
              n = {analytics.gpaCount}
            </span>
          </div>

          {loading ? (
            <div className="h-[210px] rounded-xl skeleton-obsidian" />
          ) : analytics.gpaCount === 0 ? (
            <div className="h-[210px] flex flex-col items-center justify-center text-center border border-dashed border-[var(--color-line)] rounded-xl p-6 space-y-1">
              <p className="text-sm font-medium text-[var(--color-ink)]">No GPA scores yet</p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Distribution bars appear automatically once students submit verified marksheets.
              </p>
            </div>
          ) : (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-6 gap-2 sm:gap-3 items-end h-[180px] px-1">
                {analytics.gpaBands.map((band) => {
                  const pctHeight = Math.max(band.count > 0 ? 12 : 3, (band.count / maxBandCount) * 100);
                  const isHovered = hoveredBand === band.id;
                  return (
                    <button
                      key={band.id}
                      type="button"
                      onMouseEnter={() => setHoveredBand(band.id)}
                      onMouseLeave={() => setHoveredBand(null)}
                      onFocus={() => setHoveredBand(band.id)}
                      onBlur={() => setHoveredBand(null)}
                      onClick={() => onSelectGpaBand(band.id)}
                      className="group flex flex-col items-center justify-end h-full gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] rounded-lg"
                      aria-label={`Filter Final Results to GPA ${band.label}: ${band.count} students`}
                    >
                      <span
                        className={`font-mono text-[11px] tabular-nums transition-colors ${
                          isHovered ? 'text-[var(--color-accent)] font-semibold' : 'text-[var(--color-ink-secondary)]'
                        }`}
                      >
                        {band.count}
                      </span>
                      <div className="w-full flex items-end justify-center h-[126px] rounded-t-md bg-[var(--color-canvas)]/60 border-b border-[var(--color-line)] overflow-hidden px-0.5">
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.45, ease: LUXURY_EASE }}
                          style={{
                            height: `${pctHeight}%`,
                            backgroundColor: band.count > 0 ? band.color : 'rgba(250,243,228,0.08)',
                            transformOrigin: 'bottom',
                          }}
                          className={`w-full max-w-[44px] rounded-t-md transition-opacity ${
                            band.count > 0 ? (isHovered ? 'opacity-100' : 'opacity-85') : 'opacity-60'
                          }`}
                        />
                      </div>
                      <span className="font-mono text-[11px] text-[var(--color-ink-muted)] group-hover:text-[var(--color-ink)] whitespace-nowrap">
                        {band.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-2 border-t border-[var(--color-line)] text-[var(--color-ink-secondary)] min-h-[24px]">
                {hoveredBand ? (
                  (() => {
                    const b = analytics.gpaBands.find((x) => x.id === hoveredBand);
                    return b ? (
                      <>
                        <span className="text-[var(--color-ink)]">Band {b.label}</span>
                        <span>
                          {b.count} student{b.count === 1 ? '' : 's'} · {b.pct.toFixed(1)}% — click to view
                        </span>
                      </>
                    ) : null;
                  })()
                ) : (
                  <>
                    <span className="text-[var(--color-ink-muted)]">Hover or click any bar to filter</span>
                    <span>
                      Pass band (5.0+):{' '}
                      {analytics.gpaBands
                        .filter((b) => b.id !== 'below_5')
                        .reduce((acc, b) => acc + b.count, 0)}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Submission Timeline */}
        <section className="luxury-card rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="font-display text-lg font-semibold text-[var(--color-ink)] flex items-center gap-2">
                <span>Submission timeline</span>
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Daily entries (bars) and cumulative progress (gold line) by date.
              </p>
            </div>
            {activePoint && (
              <div className="text-right font-mono tabular-nums text-xs shrink-0">
                <p className="text-[var(--color-accent)] font-semibold">
                  {activePoint.cumulativeCount} total
                </p>
                <p className="text-[11px] text-[var(--color-ink-muted)]">
                  {activePoint.label} · +{activePoint.dailyCount}
                </p>
              </div>
            )}
          </div>

          {loading ? (
            <div className="h-[210px] rounded-xl skeleton-obsidian" />
          ) : analytics.timeline.length === 0 ? (
            <div className="h-[210px] flex flex-col items-center justify-center text-center border border-dashed border-[var(--color-line)] rounded-xl p-6 space-y-1">
              <TrendingUp className="h-5 w-5 text-[var(--color-ink-muted)] mb-1" />
              <p className="text-sm font-medium text-[var(--color-ink)]">No timeline activity yet</p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Daily submission trends will plot here as classmates commit their results.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${timelineChart.width} ${timelineChart.height}`}
                  className="w-full h-[210px] select-none"
                  role="img"
                  aria-label="Submission timeline chart showing daily and cumulative submissions"
                >
                  <defs>
                    <linearGradient id="cumAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(232,196,118,0.32)" />
                      <stop offset="100%" stopColor="rgba(232,196,118,0.01)" />
                    </linearGradient>
                  </defs>

                  {timelineChart.yTicks.map((t) => (
                    <g key={t.y}>
                      <line
                        x1={timelineChart.padL}
                        x2={timelineChart.width - timelineChart.padR}
                        y1={t.y}
                        y2={t.y}
                        stroke="rgba(250,243,228,0.09)"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={timelineChart.padL - 8}
                        y={t.y + 4}
                        textAnchor="end"
                        fill="#9fb0a6"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.val}
                      </text>
                    </g>
                  ))}

                  {/* Daily Bars */}
                  {timelineChart.coords.map((c, idx) => {
                    const barW = Math.min(28, Math.max(8, timelineChart.plotW / Math.max(3, timelineChart.coords.length * 1.8)));
                    const isFocused = hoveredPointIdx === idx;
                    return (
                      <rect
                        key={`bar-${c.dateKey}`}
                        x={c.x - barW / 2}
                        y={c.barY}
                        width={barW}
                        height={Math.max(2, c.barH)}
                        rx={3}
                        fill={isFocused ? 'rgba(52,211,153,0.75)' : 'rgba(52,211,153,0.38)'}
                      />
                    );
                  })}

                  {/* Cumulative Area + Line */}
                  {timelineChart.areaPath && (
                    <path d={timelineChart.areaPath} fill="url(#cumAreaGrad)" />
                  )}
                  {timelineChart.linePath && (
                    <path
                      d={timelineChart.linePath}
                      fill="none"
                      stroke="#e8c476"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Interactive Points & X Labels */}
                  {timelineChart.coords.map((c, idx) => {
                    const showLabel =
                      timelineChart.coords.length <= 7 ||
                      idx === 0 ||
                      idx === timelineChart.coords.length - 1 ||
                      idx % Math.ceil(timelineChart.coords.length / 6) === 0;
                    const isFocused = hoveredPointIdx === idx;
                    return (
                      <g
                        key={c.dateKey}
                        onMouseEnter={() => setHoveredPointIdx(idx)}
                        onMouseLeave={() => setHoveredPointIdx(null)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={c.x - 18}
                          y={timelineChart.padT}
                          width={36}
                          height={timelineChart.plotH + 24}
                          fill="transparent"
                        />
                        <circle
                          cx={c.x}
                          cy={c.yCum}
                          r={isFocused ? 5.5 : 3.5}
                          fill="#050e0b"
                          stroke="#e8c476"
                          strokeWidth={isFocused ? 2.5 : 2}
                        />
                        {showLabel && (
                          <text
                            x={c.x}
                            y={timelineChart.height - 10}
                            textAnchor="middle"
                            fill="#9fb0a6"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {c.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-[var(--color-ink-muted)] pt-2 border-t border-[var(--color-line)]">
                <span>Cumulative (gold) · Daily count (emerald)</span>
                <span className="tabular-nums">
                  {analytics.timeline.length} active day{analytics.timeline.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Row: Top Performers Leaderboard + Grade Frequency */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 luxury-card rounded-2xl overflow-hidden">
          <div className="p-5 border-b border-[var(--color-line)] flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                Top performers
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Ranked by Semester GPA with tie-aware positions. Select a row to inspect details.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[var(--color-ink-muted)]">
              Top {analytics.topPerformers.length}
            </span>
          </div>

          {analytics.topPerformers.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--color-ink-muted)]">
              Leaderboard populates once students submit verified GPAs.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/70 text-xs text-[var(--color-ink-muted)]">
                    <th className="px-4 py-2.5 font-medium w-14">Rank</th>
                    <th className="px-4 py-2.5 font-medium">Student</th>
                    <th className="px-4 py-2.5 font-medium">Sem</th>
                    <th className="px-4 py-2.5 font-medium text-right">GPA</th>
                    <th className="px-4 py-2.5 font-medium text-right">CGPA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {analytics.topPerformers.map((entry) => (
                    <tr
                      key={`${entry.row.roster.registerNumberText}__${entry.row.semester || 'NONE'}`}
                      onClick={() => onOpenStudent(entry.row)}
                      className="row-motion cursor-pointer hover:bg-[var(--color-surface-subtle)]/70"
                    >
                      <td
                        className={`px-4 py-2.5 font-mono text-xs tabular-nums font-semibold ${
                          entry.rank <= 3 ? 'text-[var(--color-accent)]' : 'text-[var(--color-ink-muted)]'
                        }`}
                      >
                        #{entry.rank}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-[var(--color-ink)] leading-snug">
                          {entry.row.roster.officialName}
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-[var(--color-ink-muted)]">
                          {entry.row.roster.registerNumberText}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[var(--color-ink-secondary)]">
                        {entry.row.summary?.semester || entry.row.semester || '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums font-semibold text-[var(--color-accent)]">
                        {entry.gpa.toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums text-[var(--color-ink-secondary)]">
                        {entry.cgpa !== null ? entry.cgpa.toFixed(2) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="xl:col-span-5 luxury-card rounded-2xl p-5 space-y-4">
          <div className="space-y-0.5">
            <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
              Grade distribution
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Across all verified subject results in the current view.
            </p>
          </div>

          <div className="space-y-2.5 pt-1">
            {analytics.gradeDistribution.map((g) => {
              const barPct = g.count > 0 ? Math.max(4, (g.count / maxGradeCount) * 100) : 0;
              return (
                <div key={g.grade} className="grid grid-cols-[40px_1fr_76px] items-center gap-3 text-xs">
                  <span
                    className={`font-mono font-semibold ${
                      g.isPass ? 'text-[var(--color-ink)]' : 'text-[var(--color-bad)]'
                    }`}
                  >
                    {g.grade}
                  </span>
                  <div className="h-2.5 rounded-full bg-[var(--color-canvas)] border border-[var(--color-line)] overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.4, ease: LUXURY_EASE }}
                      style={{ width: `${barPct}%`, transformOrigin: 'left' }}
                      className={`h-full rounded-full ${
                        g.grade === 'S'
                          ? 'bg-[var(--color-accent)]'
                          : g.isPass
                            ? 'bg-[var(--color-ok)]'
                            : 'bg-[var(--color-bad)]'
                      }`}
                    />
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-right text-[var(--color-ink-secondary)]">
                    {g.count} · {g.pct.toFixed(0)}%
                  </span>
                </div>
              );
            })}
          </div>

          {analytics.nonGradeStatusCounts.length > 0 && (
            <div className="pt-3 border-t border-[var(--color-line)] space-y-1.5">
              <p className="text-xs font-medium text-[var(--color-ink-muted)]">Non-grade statuses</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[var(--color-ink-secondary)]">
                {analytics.nonGradeStatusCounts.map((s) => (
                  <span key={s.status}>
                    {s.label}: <strong className="text-[var(--color-ink)]">{s.count}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
        </>
      )}

      {/* SUB-VIEW: Subjects & Backlogs */}
      {subView === 'subjects' && (
        <section className="luxury-card rounded-2xl overflow-hidden">
          <div className="p-5 border-b border-[var(--color-line)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                Subject-wise pass rates &amp; backlogs
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Click any subject row with U-grade or non-grade entries to expand the exact student list.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[var(--color-ink-muted)]">
              {sortedSubjects.length} course{sortedSubjects.length === 1 ? '' : 's'}
            </span>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-11 rounded-lg skeleton-obsidian" />
              ))}
            </div>
          ) : sortedSubjects.length === 0 ? (
            <div className="p-12 text-center text-xs text-[var(--color-ink-muted)]">
              Subject analytics appear once classmates submit verified subject results.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/70 text-[var(--color-ink-muted)]">
                    <th className="px-4 py-3 font-medium w-8" />
                    <th className="px-3 py-3 font-medium">
                      <button type="button" onClick={() => toggleSubjectSort('code')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>Course Code</span>
                        {renderSubjectSortIcon('code')}
                      </button>
                    </th>
                    <th className="px-3 py-3 font-medium">Course Name</th>
                    <th className="px-3 py-3 font-medium text-right">
                      <button type="button" onClick={() => toggleSubjectSort('entries')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>Entries</span>
                        {renderSubjectSortIcon('entries')}
                      </button>
                    </th>
                    <th className="px-3 py-3 font-medium text-right">
                      <button type="button" onClick={() => toggleSubjectSort('passPct')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>Pass %</span>
                        {renderSubjectSortIcon('passPct')}
                      </button>
                    </th>
                    <th className="px-3 py-3 font-medium text-right">
                      <button type="button" onClick={() => toggleSubjectSort('avgGp')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>Avg GP</span>
                        {renderSubjectSortIcon('avgGp')}
                      </button>
                    </th>
                    <th className="px-3 py-3 font-medium text-right">
                      <button type="button" onClick={() => toggleSubjectSort('uCount')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>U Grades</span>
                        {renderSubjectSortIcon('uCount')}
                      </button>
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <button type="button" onClick={() => toggleSubjectSort('nonGradeCount')} className="inline-flex items-center gap-1 hover:text-[var(--color-ink)] cursor-pointer">
                        <span>Non-Grade</span>
                        {renderSubjectSortIcon('nonGradeCount')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {sortedSubjects.map((sub) => {
                    const hasFlagged = sub.flaggedStudents.length > 0;
                    const isExpanded = expandedCourseCode === sub.courseCode;
                    return (
                      <tr key={sub.courseCode} className="group">
                        <td colSpan={8} className="p-0">
                          <button
                            type="button"
                            disabled={!hasFlagged}
                            onClick={() =>
                              setExpandedCourseCode((prev) => (prev === sub.courseCode ? null : sub.courseCode))
                            }
                            className={`w-full grid grid-cols-[32px_100px_minmax(160px,1fr)_68px_76px_68px_76px_84px] items-center text-left transition-colors ${
                              hasFlagged
                                ? 'cursor-pointer hover:bg-[var(--color-surface-subtle)]/70'
                                : 'cursor-default'
                            }`}
                          >
                            <span className="px-3 py-3 text-[var(--color-ink-muted)] flex justify-center">
                              {hasFlagged ? (
                                isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 text-[var(--color-accent)]" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )
                              ) : null}
                            </span>
                            <span className="px-3 py-3 font-mono font-semibold text-[var(--color-accent)]">
                              {sub.courseCode}
                            </span>
                            <span className="px-3 py-3 text-[var(--color-ink)] truncate pr-4">
                              {sub.courseName}
                            </span>
                            <span className="px-3 py-3 font-mono tabular-nums text-right text-[var(--color-ink-secondary)]">
                              {sub.entries}
                            </span>
                            <span
                              className={`px-3 py-3 font-mono tabular-nums text-right font-semibold ${
                                sub.passPct < 75
                                  ? 'text-[var(--color-bad)]'
                                  : sub.passPct < 90
                                    ? 'text-[var(--color-warn)]'
                                    : 'text-[var(--color-ok)]'
                              }`}
                            >
                              {sub.gradedCount > 0 ? `${sub.passPct.toFixed(0)}%` : '—'}
                            </span>
                            <span className="px-3 py-3 font-mono tabular-nums text-right text-[var(--color-ink)]">
                              {sub.avgGp !== null ? sub.avgGp.toFixed(2) : '—'}
                            </span>
                            <span
                              className={`px-3 py-3 font-mono tabular-nums text-right font-semibold ${
                                sub.uCount > 0 ? 'text-[var(--color-bad)]' : 'text-[var(--color-ink-muted)]'
                              }`}
                            >
                              {sub.uCount}
                            </span>
                            <span
                              className={`px-4 py-3 font-mono tabular-nums text-right ${
                                sub.nonGradeCount > 0 ? 'text-[var(--color-warn)] font-semibold' : 'text-[var(--color-ink-muted)]'
                              }`}
                            >
                              {sub.nonGradeCount}
                            </span>
                          </button>

                          {isExpanded && hasFlagged && (
                            <div className="bg-[var(--color-canvas)]/70 border-t border-[var(--color-line)] px-6 py-3 space-y-2">
                              <p className="text-[11px] font-mono text-[var(--color-ink-muted)]">
                                Students with U grade or non-grade status in {sub.courseCode} ({sub.flaggedStudents.length})
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                {sub.flaggedStudents.map((fs) => (
                                  <button
                                    key={`${sub.courseCode}-${fs.row.roster.registerNumberText}`}
                                    type="button"
                                    onClick={() => onOpenStudent(fs.row)}
                                    className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] hover:border-[var(--color-accent-border)] px-3 py-2 text-left transition-colors cursor-pointer"
                                  >
                                    <p className="font-medium text-[var(--color-ink)] truncate">
                                      {fs.row.roster.officialName}
                                    </p>
                                    <p className="font-mono text-[11px] tabular-nums text-[var(--color-ink-muted)] flex items-center justify-between gap-2 mt-0.5">
                                      <span>{fs.row.roster.registerNumberText}</span>
                                      <span className={fs.grade === 'U' ? 'text-[var(--color-bad)] font-semibold' : 'text-[var(--color-warn)] font-semibold'}>
                                        {fs.grade || fs.resultStatus}
                                        {fs.gradePoint ? ` (${fs.gradePoint})` : ''}
                                      </span>
                                    </p>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SUB-VIEW: Cross-Semester Progression */}
      {subView === 'cross_sem' && (
        <div className="space-y-6">
          {crossSemester.classStats.length === 0 ? (
            <section className="luxury-card rounded-2xl p-12 text-center space-y-1.5">
              <p className="text-sm font-semibold text-[var(--color-ink)]">No multi-semester submissions yet</p>
              <p className="text-xs text-[var(--color-ink-muted)]">
                Semester-over-semester averages and student GPA trends appear here as results are recorded across semesters.
              </p>
            </section>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {crossSemester.classStats.map((st) => (
                  <div key={st.semester} className="luxury-card rounded-2xl p-5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-[var(--color-accent)] font-semibold">Semester {st.semester}</span>
                      <span className="text-[var(--color-ink-muted)] tabular-nums">{st.submittedCount} submitted</span>
                    </div>
                    <p className="font-display text-3xl font-semibold tabular-nums text-[var(--color-ink)]">
                      {st.avgGpa !== null ? st.avgGpa.toFixed(2) : '—'}
                    </p>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--color-ink-secondary)] pt-1 border-t border-[var(--color-line)]">
                      <span>Avg CGPA: {st.avgCgpa !== null ? st.avgCgpa.toFixed(2) : '—'}</span>
                      <span>Top: {st.highestGpa !== null ? st.highestGpa.toFixed(2) : '—'}</span>
                    </div>
                  </div>
                ))}
              </div>

              <section className="luxury-card rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-[var(--color-line)] flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                      Student progression across semesters
                    </h3>
                    <p className="text-xs text-[var(--color-ink-muted)]">
                      Delta compares each student’s latest recorded semester GPA against their earliest.
                    </p>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-[var(--color-ink-muted)]">
                    {crossSemester.students.length} students
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/70 text-[var(--color-ink-muted)]">
                        <th className="px-4 py-3 font-medium">Student</th>
                        {crossSemester.activeSemesters.map((sem) => (
                          <th key={sem} className="px-3 py-3 font-medium text-right font-mono">
                            Sem {sem}
                          </th>
                        ))}
                        <th className="px-3 py-3 font-medium text-right">Avg GPA</th>
                        <th className="px-4 py-3 font-medium text-right">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line)]">
                      {crossSemester.students.map((st) => {
                        const latestSem = st.semestersSubmitted[st.semestersSubmitted.length - 1];
                        const openTarget = latestSem ? st.bySemester[latestSem]?.row : undefined;
                        return (
                          <tr
                            key={st.roster.registerNumberText}
                            onClick={() => openTarget && onOpenStudent(openTarget)}
                            className={openTarget ? 'row-motion cursor-pointer hover:bg-[var(--color-surface-subtle)]/70' : ''}
                          >
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-[var(--color-ink)]">{st.roster.officialName}</p>
                              <p className="font-mono text-[11px] tabular-nums text-[var(--color-ink-muted)]">
                                {st.roster.registerNumberText}
                              </p>
                            </td>
                            {crossSemester.activeSemesters.map((sem) => {
                              const entry = st.bySemester[sem];
                              return (
                                <td key={sem} className="px-3 py-2.5 font-mono tabular-nums text-right text-[var(--color-ink-secondary)]">
                                  {entry && entry.gpa !== null ? entry.gpa.toFixed(2) : '—'}
                                </td>
                              );
                            })}
                            <td className="px-3 py-2.5 font-mono tabular-nums text-right font-semibold text-[var(--color-ink)]">
                              {st.avgGpa !== null ? st.avgGpa.toFixed(2) : '—'}
                            </td>
                            <td
                              className={`px-4 py-2.5 font-mono tabular-nums text-right font-semibold ${
                                st.deltaGpa === null
                                  ? 'text-[var(--color-ink-muted)]'
                                  : st.deltaGpa > 0
                                    ? 'text-[var(--color-ok)]'
                                    : st.deltaGpa < 0
                                      ? 'text-[var(--color-bad)]'
                                      : 'text-[var(--color-ink-secondary)]'
                              }`}
                            >
                              {st.deltaGpa === null
                                ? '—'
                                : `${st.deltaGpa > 0 ? '+' : ''}${st.deltaGpa.toFixed(2)}`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
