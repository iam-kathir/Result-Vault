import { EditableSubjectRow, ExtractedDocumentResult } from '../types/domain';

export interface ExtractionBatchItem {
  label: string;
  fileName: string;
  result: ExtractedDocumentResult;
}

export const MAX_SCREENSHOT_BATCH_SIZE = 6;

/**
 * Converts OCR confidence strings (e.g. "92%", "text", "ocr", "") into a sortable score.
 */
function confidenceToScore(confidence: string | undefined, fallbackDocScore = 0): number {
  if (!confidence) return fallbackDocScore;
  const trimmed = confidence.trim().toLowerCase();
  if (!trimmed) return fallbackDocScore;
  if (trimmed === 'text' || trimmed === 'pdf_text' || trimmed === 'high') return 100;
  if (trimmed === 'medium') return 65;
  if (trimmed === 'low') return 35;
  const pct = trimmed.match(/(\d+(?:\.\d+)?)\s*%?/);
  if (pct) {
    const val = Number(pct[1]);
    if (Number.isFinite(val)) return Math.max(0, Math.min(100, val));
  }
  if (trimmed === 'ocr') return Math.max(50, fallbackDocScore);
  return fallbackDocScore;
}

function normalizeToken(value: string | undefined): string {
  return (value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function formatReading(row: EditableSubjectRow): string {
  if (row.resultStatus && row.resultStatus !== 'GRADED' && row.resultStatus !== 'ATTENDED') {
    return row.officialStatusCode || row.resultStatus;
  }
  const grade = row.verifiedGrade || '—';
  const gp = row.verifiedGradePoint || '—';
  return `${grade}/${gp}`;
}

function isStatusWithGrade(status: EditableSubjectRow['resultStatus']): boolean {
  return status === '' || status === 'GRADED' || status === 'ATTENDED';
}

function pickBestValue(
  candidates: Array<{ value: string; confidence: string; docConfidence: number; label: string }>,
  normalizeFn: (v: string) => string = (v) => v.trim().toUpperCase()
): { best: string; bestConfidence: string; conflict: boolean; summary: string } {
  const nonEmpty = candidates.filter((c) => c.value.trim().length > 0);
  if (nonEmpty.length === 0) {
    return { best: '', bestConfidence: '', conflict: false, summary: '' };
  }

  let winner = nonEmpty[0];
  let winnerScore = confidenceToScore(winner.confidence, winner.docConfidence);
  for (let i = 1; i < nonEmpty.length; i++) {
    const cand = nonEmpty[i];
    const score = confidenceToScore(cand.confidence, cand.docConfidence);
    if (score > winnerScore) {
      winner = cand;
      winnerScore = score;
    }
  }

  const distinct = new Map<string, string[]>();
  for (const c of nonEmpty) {
    const key = normalizeFn(c.value);
    const existing = distinct.get(key) || [];
    existing.push(`${c.label}: ${c.value.trim()}`);
    distinct.set(key, existing);
  }

  const conflict = distinct.size > 1;
  const summary = conflict
    ? Array.from(distinct.values())
        .map((list) => list.join(', '))
        .join(' vs ')
    : '';

  return {
    best: winner.value,
    bestConfidence: winner.confidence,
    conflict,
    summary,
  };
}

/**
 * Smart-merges 1 or more locally extracted marksheet results into a single
 * ExtractedDocumentResult without losing data or hiding disagreements.
 *
 * Rules:
 * - Single item returns cleanly untouched.
 * - Subjects merge by courseCode: fills blanks automatically, picks the higher-confidence
 *   reading when two screenshots detect the same row, and flags grade/GP/status conflicts.
 * - Register number, name, and GPA pick the highest-confidence value and warn on mismatches.
 * - Unmatched courses are deduplicated across screenshots.
 */
export function mergeExtractedResults(items: ExtractionBatchItem[]): ExtractedDocumentResult | null {
  if (items.length === 0) return null;
  if (items.length === 1) return items[0].result;

  const docScores = items.map((it) => it.result.ocrStats?.pass1Confidence ?? (it.result.method === 'PDF_TEXT' ? 100 : 50));
  const warnings: string[] = [];
  const seenGenericWarnings = new Set<string>();

  // Base subject order comes from the first extracted result
  const baseSubjects = items[0].result.subjects;
  const allCodesInOrder = baseSubjects.map((s) => s.courseCode);
  const subjectMaps = items.map((it) => new Map(it.result.subjects.map((s) => [s.courseCode, s])));

  const conflictMessages: string[] = [];

  const mergedSubjects: EditableSubjectRow[] = allCodesInOrder.map((code, idx) => {
    const fallback = baseSubjects[idx];
    const detections = items
      .map((it, i) => ({
        item: it,
        row: subjectMaps[i].get(code),
        docScore: docScores[i],
      }))
      .filter((entry): entry is { item: ExtractionBatchItem; row: EditableSubjectRow; docScore: number } =>
        Boolean(entry.row && entry.row.detectedInDoc)
      );

    if (detections.length === 0) {
      return { ...fallback };
    }

    if (detections.length === 1) {
      return { ...detections[0].row };
    }

    // Multiple screenshots detected this subject — choose highest-confidence row as base
    let bestEntry = detections[0];
    let bestScore = confidenceToScore(bestEntry.row.ocrConfidence, bestEntry.docScore);

    for (let i = 1; i < detections.length; i++) {
      const entry = detections[i];
      const score = confidenceToScore(entry.row.ocrConfidence, entry.docScore);
      const bestHasValue = Boolean(
        bestEntry.row.verifiedGrade || bestEntry.row.verifiedGradePoint || bestEntry.row.officialStatusCode
      );
      const entryHasValue = Boolean(
        entry.row.verifiedGrade || entry.row.verifiedGradePoint || entry.row.officialStatusCode
      );

      if ((entryHasValue && !bestHasValue) || (entryHasValue === bestHasValue && score > bestScore)) {
        bestEntry = entry;
        bestScore = score;
      }
    }

    const merged: EditableSubjectRow = { ...bestEntry.row };

    // Fill any blank fields from other detections
    for (const d of detections) {
      if (d === bestEntry) continue;
      if (!merged.resultStatus && d.row.resultStatus) merged.resultStatus = d.row.resultStatus;
      if (!merged.officialStatusCode && d.row.officialStatusCode) merged.officialStatusCode = d.row.officialStatusCode;
      if (isStatusWithGrade(merged.resultStatus)) {
        if (!merged.verifiedGrade && d.row.verifiedGrade) {
          merged.verifiedGrade = d.row.verifiedGrade;
          if (!merged.ocrGrade) merged.ocrGrade = d.row.ocrGrade;
        }
        if (!merged.verifiedGradePoint && d.row.verifiedGradePoint) {
          merged.verifiedGradePoint = d.row.verifiedGradePoint;
          if (!merged.ocrGradePoint) merged.ocrGradePoint = d.row.ocrGradePoint;
        }
      }
      if (!merged.ocrRawCode && d.row.ocrRawCode) merged.ocrRawCode = d.row.ocrRawCode;
      if (d.row.hasFootnoteAsterisk) merged.hasFootnoteAsterisk = true;
    }

    // Detect real conflicts (grade, grade point, or status disagreement)
    const distinctReadings = new Map<string, string[]>();
    for (const d of detections) {
      const hasComparable = Boolean(
        d.row.verifiedGrade ||
          d.row.verifiedGradePoint ||
          d.row.officialStatusCode ||
          (d.row.resultStatus && d.row.resultStatus !== 'GRADED' && d.row.resultStatus !== 'ATTENDED')
      );
      if (!hasComparable) continue;
      const sig = `${d.row.resultStatus}|${normalizeToken(d.row.officialStatusCode)}|${normalizeToken(d.row.verifiedGrade)}|${normalizeToken(d.row.verifiedGradePoint)}`;
      const labels = distinctReadings.get(sig) || [];
      labels.push(`${d.item.label}: ${formatReading(d.row)}`);
      distinctReadings.set(sig, labels);
    }

    if (distinctReadings.size > 1) {
      const summary = Array.from(distinctReadings.values())
        .map((list) => list.join(', '))
        .join(' vs ');
      const note = `Screenshots disagreed (${summary}) — kept higher-confidence value (${formatReading(merged)}). Confirm visually.`;
      merged.lowConfidenceReason = merged.lowConfidenceReason
        ? `${merged.lowConfidenceReason} ${note}`
        : note;
      conflictMessages.push(`${code}: ${summary}`);
    }

    return merged;
  });

  if (conflictMessages.length > 0) {
    warnings.push(
      `Conflicting readings found across screenshots — double-check: ${conflictMessages.join('; ')}.`
    );
  }

  // Merge identity & GPA
  const regResult = pickBestValue(
    items.map((it, i) => ({
      value: it.result.extractedRegisterNumber,
      confidence: it.result.extractedRegisterConfidence,
      docConfidence: docScores[i],
      label: it.label,
    })),
    normalizeToken
  );
  if (regResult.conflict) {
    warnings.push(`Register number differed across screenshots (${regResult.summary}). Verify before submitting.`);
  }

  const nameResult = pickBestValue(
    items.map((it, i) => ({
      value: it.result.extractedName,
      confidence: it.result.extractedNameConfidence,
      docConfidence: docScores[i],
      label: it.label,
    })),
    (v) => v.trim().toUpperCase().replace(/\s+/g, ' ')
  );
  if (nameResult.conflict) {
    warnings.push(`Student name differed across screenshots (${nameResult.summary}).`);
  }

  const gpaResult = pickBestValue(
    items.map((it, i) => ({
      value: it.result.extractedGpa,
      confidence: it.result.extractedGpaConfidence,
      docConfidence: docScores[i],
      label: it.label,
    })),
    normalizeToken
  );
  if (gpaResult.conflict) {
    warnings.push(`Semester GPA differed across screenshots (${gpaResult.summary}). Confirm the exact value from your marksheet.`);
  }

  const gpaRawResult = pickBestValue(
    items.map((it, i) => ({
      value: it.result.extractedGpaRaw,
      confidence: it.result.extractedGpaConfidence,
      docConfidence: docScores[i],
      label: it.label,
    })),
    normalizeToken
  );

  // Deduplicate unmatched courses across screenshots
  const unmatchedMap = new Map<string, ExtractedDocumentResult['unmatchedCourses'][number]>();
  for (let i = 0; i < items.length; i++) {
    for (const u of items[i].result.unmatchedCourses) {
      const key = `${normalizeToken(u.normalizedCourseCode || u.rawCourseCode)}|${normalizeToken(u.rawGrade)}|${normalizeToken(u.rawGradePoint)}|${normalizeToken(u.rawCourseName)}`;
      if (!unmatchedMap.has(key)) {
        unmatchedMap.set(key, { ...u, pageNumber: i + 1 });
      }
    }
  }

  // Combine per-image warnings without repeating identical generic boilerplate
  for (const it of items) {
    for (const w of it.result.warnings) {
      const trimmed = w.trim();
      if (!trimmed) continue;
      const genericKey = trimmed.toLowerCase();
      if (genericKey.includes('assistive only')) {
        if (!seenGenericWarnings.has('assistive')) {
          seenGenericWarnings.add('assistive');
          warnings.push('Image OCR across multiple screenshots is assistive only. Double-check every grade, GP, and decimal.');
        }
        continue;
      }
      if (seenGenericWarnings.has(genericKey)) continue;
      seenGenericWarnings.add(genericKey);
      warnings.push(`${it.label}: ${trimmed}`);
    }
  }

  // Aggregate raw extracted lines with screenshot labels
  const rawLinesPreview: string[] = [];
  for (const it of items) {
    if (it.result.rawLinesPreview.length > 0) {
      rawLinesPreview.push(`--- ${it.label}: ${it.fileName} ---`);
      rawLinesPreview.push(...it.result.rawLinesPreview);
    }
  }

  // Aggregate OCR stats
  const pass1Values = items
    .map((it) => it.result.ocrStats?.pass1Confidence)
    .filter((v): v is number => typeof v === 'number');
  const pass2Values = items
    .map((it) => it.result.ocrStats?.pass2Confidence)
    .filter((v): v is number => typeof v === 'number');
  const maxPasses = items.reduce((acc, it) => Math.max(acc, it.result.ocrStats?.passesRun || 1), 1);
  const totalRecovered = items.reduce((acc, it) => acc + (it.result.ocrStats?.matchedFromPass2 || 0), 0);
  const avg = (arr: number[]) => (arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : undefined);

  const nonOptionalRows = mergedSubjects.filter((s) => s.courseType !== 'OPTIONAL');
  const nonOptionalReliable = nonOptionalRows.filter(
    (s) => s.detectedInDoc && !s.lowConfidenceReason
  ).length;
  const nonOptionalTarget = nonOptionalRows.length;

  return {
    sourceLabel: `${items.length} screenshots merged`,
    method: 'TESSERACT',
    pageCount: items.reduce((sum, it) => sum + Math.max(1, it.result.pageCount), 0),
    textLayerUsable: false,
    otherTenCoursesFoundReliably: nonOptionalTarget > 0 && nonOptionalReliable >= nonOptionalTarget,
    extractedName: nameResult.best,
    extractedNameConfidence: nameResult.bestConfidence,
    extractedRegisterNumber: regResult.best,
    extractedRegisterConfidence: regResult.bestConfidence,
    extractedGpa: gpaResult.best,
    extractedGpaRaw: gpaResult.best || gpaRawResult.best,
    extractedGpaConfidence: gpaResult.best ? gpaResult.bestConfidence : gpaRawResult.bestConfidence,
    subjects: mergedSubjects,
    unmatchedCourses: Array.from(unmatchedMap.values()),
    warnings,
    rawLinesPreview,
    hasAsteriskFootnote: items.some((it) => Boolean(it.result.hasAsteriskFootnote)),
    ocrStats: {
      skewAngleDeg: items[0].result.ocrStats?.skewAngleDeg ?? 0,
      passesRun: maxPasses,
      pass1Confidence: avg(pass1Values),
      pass2Confidence: avg(pass2Values),
      matchedFromPass2: totalRecovered,
    },
  };
}
