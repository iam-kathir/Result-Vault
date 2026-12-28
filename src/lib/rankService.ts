import { SEMESTER_OPTIONS } from '../data/specConstants';
import { ConfigRecord, DerivedFinalResultRow, SemesterCode } from '../types/domain';
import { isPendingAcademicMarker, sanitizeFormulaCell } from './validation';

export type RankMode = 'GPA' | 'CGPA';
export type RankReleaseScope = 'BOTH' | 'GPA' | 'CGPA';

export interface RankedStudentEntry {
  registerNumberText: string;
  officialName: string;
  semester: SemesterCode | '';
  rawScore: string;
  numericScore: number | null;
  rank: number | null;
  isTied: boolean;
  status: 'RANKED' | 'PENDING_RESULT' | 'NOT_SUBMITTED';
  row: DerivedFinalResultRow;
}

export interface RankComputationResult {
  mode: RankMode;
  ranked: RankedStudentEntry[];
  unranked: RankedStudentEntry[];
  rankedCount: number;
  pendingResultCount: number;
  notSubmittedCount: number;
  topScore: number | null;
  averageScore: number | null;
}

export interface ReleasedPersonalRank {
  released: boolean;
  scope: RankReleaseScope;
  semester: string;
  gpa: {
    rank: number | null;
    isTied: boolean;
    totalRanked: number;
    topScore: string;
    avgScore: string;
  } | null;
  cgpa: {
    rank: number | null;
    isTied: boolean;
    totalRanked: number;
    topScore: string;
    avgScore: string;
  } | null;
}

/**
 * Computes competition ranking (1, 1, 3) across active roster students.
 * Students who entered NA, NR, or PENDING or have not submitted are placed in `unranked`.
 */
export function computeClassRanks(
  rows: DerivedFinalResultRow[],
  mode: RankMode
): RankComputationResult {
  const bestByReg = new Map<string, DerivedFinalResultRow>();

  for (const r of rows) {
    if (!r.roster.active) continue;
    const reg = r.roster.registerNumberText;
    const existing = bestByReg.get(reg);
    if (!existing) {
      bestByReg.set(reg, r);
      continue;
    }
    const existingSubmitted = existing.submissionStateLabel === 'SUBMITTED';
    const nextSubmitted = r.submissionStateLabel === 'SUBMITTED';
    if (nextSubmitted && !existingSubmitted) {
      bestByReg.set(reg, r);
      continue;
    }
    if (nextSubmitted === existingSubmitted) {
      const existingSemIdx = existing.semester ? SEMESTER_OPTIONS.indexOf(existing.semester) : -1;
      const nextSemIdx = r.semester ? SEMESTER_OPTIONS.indexOf(r.semester) : -1;
      if (nextSemIdx > existingSemIdx) {
        bestByReg.set(reg, r);
      }
    }
  }

  const activeUnique = [...bestByReg.values()];

  const scored: RankedStudentEntry[] = [];
  const unranked: RankedStudentEntry[] = [];

  for (const row of activeUnique) {
    const rawScore =
      mode === 'GPA'
        ? (row.summary?.semesterIiiGpa || '').trim()
        : (row.summary?.cgpaUpToSemesterIii || '').trim();

    if (row.submissionStateLabel !== 'SUBMITTED') {
      unranked.push({
        registerNumberText: row.roster.registerNumberText,
        officialName: row.roster.officialName,
        semester: row.semester || '',
        rawScore: '',
        numericScore: null,
        rank: null,
        isTied: false,
        status: 'NOT_SUBMITTED',
        row,
      });
      continue;
    }

    if (isPendingAcademicMarker(rawScore)) {
      unranked.push({
        registerNumberText: row.roster.registerNumberText,
        officialName: row.roster.officialName,
        semester: row.semester || '',
        rawScore: rawScore.toUpperCase(),
        numericScore: null,
        rank: null,
        isTied: false,
        status: 'PENDING_RESULT',
        row,
      });
      continue;
    }

    const num = parseFloat(rawScore);
    if (!Number.isFinite(num) || num < 0 || num > 10) {
      unranked.push({
        registerNumberText: row.roster.registerNumberText,
        officialName: row.roster.officialName,
        semester: row.semester || '',
        rawScore: rawScore || 'PENDING',
        numericScore: null,
        rank: null,
        isTied: false,
        status: 'PENDING_RESULT',
        row,
      });
      continue;
    }

    scored.push({
      registerNumberText: row.roster.registerNumberText,
      officialName: row.roster.officialName,
      semester: row.semester || '',
      rawScore,
      numericScore: num,
      rank: null,
      isTied: false,
      status: 'RANKED',
      row,
    });
  }

  // Sort strictly descending by score, then alphabetically by register number
  scored.sort(
    (a, b) =>
      (b.numericScore ?? -1) - (a.numericScore ?? -1) ||
      a.registerNumberText.localeCompare(b.registerNumberText)
  );

  // Competition ranking: 1, 1, 3
  let prevScore: number | null = null;
  let currentRank = 0;
  const freq = new Map<number, number>();
  for (let i = 0; i < scored.length; i++) {
    const score = scored[i].numericScore!;
    if (prevScore === null || Math.abs(score - prevScore) > 0.0001) {
      currentRank = i + 1;
      prevScore = score;
    }
    scored[i].rank = currentRank;
    freq.set(currentRank, (freq.get(currentRank) || 0) + 1);
  }
  for (const entry of scored) {
    entry.isTied = entry.rank !== null && (freq.get(entry.rank) || 0) > 1;
  }

  unranked.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'PENDING_RESULT' ? -1 : 1;
    return a.registerNumberText.localeCompare(b.registerNumberText);
  });

  const numericValues = scored.map((s) => s.numericScore!).filter((v) => Number.isFinite(v));
  const topScore = numericValues.length > 0 ? Math.max(...numericValues) : null;
  const averageScore =
    numericValues.length > 0
      ? numericValues.reduce((acc, v) => acc + v, 0) / numericValues.length
      : null;

  return {
    mode,
    ranked: scored,
    unranked,
    rankedCount: scored.length,
    pendingResultCount: unranked.filter((u) => u.status === 'PENDING_RESULT').length,
    notSubmittedCount: unranked.filter((u) => u.status === 'NOT_SUBMITTED').length,
    topScore,
    averageScore,
  };
}

/**
 * Splits ranked entries into <= 440 char chunks fitting Firestore config's 500-char string rule.
 * Uses exact full registerNumberText so lateral entry exceptions never collide.
 */
export function serializeRankChunks(entries: RankedStudentEntry[]): string[] {
  const tokens = entries
    .filter((e) => e.rank !== null)
    .map((e) => `${e.registerNumberText}:${e.rank}${e.isTied ? 'T' : ''}`);
  const chunks: string[] = [];
  let current = '';
  for (const tok of tokens) {
    const next = current ? `${current},${tok}` : tok;
    if (next.length > 440) {
      chunks.push(current);
      current = tok;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseRankFromChunks(
  configs: ConfigRecord[],
  prefix: 'RANKS_GPA_' | 'RANKS_CGPA_',
  regNo: string
): { rank: number | null; isTied: boolean } {
  const relevant = configs
    .filter((c) => c.key.startsWith(prefix) && /^\d+$/.test(c.key.slice(prefix.length)))
    .sort((a, b) => Number(a.key.slice(prefix.length)) - Number(b.key.slice(prefix.length)));

  const target = regNo.trim();
  for (const cfg of relevant) {
    if (!cfg.value) continue;
    const pairs = cfg.value.split(',');
    for (const pair of pairs) {
      const [reg, rawRank] = pair.split(':');
      if (reg === target && rawRank) {
        const isTied = rawRank.endsWith('T');
        const parsedRank = parseInt(isTied ? rawRank.slice(0, -1) : rawRank, 10);
        if (Number.isFinite(parsedRank) && parsedRank > 0) {
          return { rank: parsedRank, isTied };
        }
      }
    }
  }
  return { rank: null, isTied: false };
}

function parseRankMeta(raw: string | undefined): { totalRanked: number; topScore: string; avgScore: string } {
  if (!raw) return { totalRanked: 0, topScore: '—', avgScore: '—' };
  const [totalStr, topStr, avgStr] = raw.split('|');
  return {
    totalRanked: parseInt(totalStr || '0', 10) || 0,
    topScore: topStr || '—',
    avgScore: avgStr || '—',
  };
}

/**
 * Privacy-safe reader for StudentPortal: reads ONLY the signed-in student's own released rank
 * plus aggregate class stats (never exposing classmates' names, register numbers, or scores).
 */
export function getReleasedRankForStudent(
  configs: ConfigRecord[],
  registerNumberText: string
): ReleasedPersonalRank {
  const map = new Map(configs.map((c) => [c.key, c.value]));
  const released = map.get('RANKS_RELEASED') === 'TRUE';
  const rawScope = (map.get('RANKS_RELEASED_SCOPE') || 'BOTH').toUpperCase();
  const scope: RankReleaseScope = rawScope === 'GPA' || rawScope === 'CGPA' ? rawScope : 'BOTH';
  const semester = (map.get('RANKS_RELEASED_SEMESTER') || 'III').toUpperCase();

  if (!released) {
    return { released: false, scope, semester, gpa: null, cgpa: null };
  }

  const gpaMeta = parseRankMeta(map.get('RANKS_GPA_META'));
  const cgpaMeta = parseRankMeta(map.get('RANKS_CGPA_META'));
  const myGpa = scope === 'BOTH' || scope === 'GPA' ? parseRankFromChunks(configs, 'RANKS_GPA_', registerNumberText) : null;
  const myCgpa = scope === 'BOTH' || scope === 'CGPA' ? parseRankFromChunks(configs, 'RANKS_CGPA_', registerNumberText) : null;

  return {
    released: true,
    scope,
    semester,
    gpa: myGpa ? { ...myGpa, ...gpaMeta } : null,
    cgpa: myCgpa ? { ...myCgpa, ...cgpaMeta } : null,
  };
}

export function exportRanksCsv(
  result: RankComputationResult,
  semesterLabel: string
): void {
  const headers = ['Rank', 'Tied', 'Register Number', 'Student Name', 'Semester', result.mode === 'GPA' ? 'Semester GPA' : 'Overall CGPA', 'Status'];
  const rows: string[][] = [];

  for (const e of result.ranked) {
    rows.push([
      String(e.rank ?? ''),
      e.isTied ? 'Yes' : 'No',
      e.registerNumberText,
      e.officialName,
      e.semester || semesterLabel,
      e.rawScore,
      'RANKED',
    ]);
  }
  for (const u of result.unranked) {
    rows.push([
      '—',
      'No',
      u.registerNumberText,
      u.officialName,
      u.semester || semesterLabel,
      u.rawScore || '—',
      u.status === 'PENDING_RESULT' ? 'PENDING_RESULT' : 'NOT_SUBMITTED',
    ]);
  }

  const escape = (v: string) => {
    const safe = sanitizeFormulaCell(v);
    if (/[",\n\r]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`;
    return safe;
  };
  const csv = [headers, ...rows].map((line) => line.map(escape).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Class_Ranks_${result.mode}_${semesterLabel.replace(/\s+/g, '_')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
