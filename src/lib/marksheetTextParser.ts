import { APPROVED_GRADES } from '../data/specConstants';
import {
  EditableSubjectRow,
  ExtractedDocumentResult,
  ExtractionMethod,
  GradeValue,
  ResultStatus,
  SubjectMasterRecord,
} from '../types/domain';
import { normalizeRegisterString, parseAcademicDecimal } from './validation';

export interface ExtractionProgress {
  stage: 'validating' | 'pdf_text' | 'pdf_render' | 'ocr_load' | 'ocr_run' | 'parsing' | 'done';
  label: string;
  percent: number;
}

export interface PositionedToken {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface VisualRow {
  page: number;
  y: number;
  tokens: PositionedToken[];
  text: string;
  confidence?: number;
}

export interface SampleMarksheetCase {
  id: string;
  label: string;
  description: string;
  method: ExtractionMethod;
  textLayerUsable: boolean;
  lines: string[];
}

export const SAMPLE_MARKSHEET_CASES: SampleMarksheetCase[] = [
  {
    id: 'selectable_pdf_all_clear',
    label: 'Selectable PDF — All 11 courses (Modern Data attended)',
    description: 'Clean text-layer marksheet with exact decimal GPA and Modern Data present.',
    method: 'PDF_TEXT',
    textLayerUsable: true,
    lines: [
      'PROVISIONAL RESULT — SEMESTER III (NOVEMBER/DECEMBER 2026)',
      'Register Number: 2503717673821018',
      'Student Name: Arjun Subramanian',
      'Course Code   Course Title                                       Grade   Grade Point',
      '25DC12        Intelligent Systems                                A+      9',
      '25DC13        Object Oriented Programming Using Java             A       8',
      '25DC21        Intelligent Systems Laboratory                     S       10',
      '25DC22        Object Oriented Programming Using Java Laboratory  S       10',
      '25DC32        Advanced Data Structures and Design Techniques     A+      9',
      '25DC33        Database Systems                                   A       8',
      '25DC34        Computer Networks                                  B+      7',
      '25DSM311      Business Statistics                                A+      9',
      '25DSM321      Business Statistical Laboratory                    S       10',
      '25MC21        Human Values and Professional Ethics               PRESENT -',
      '25SSOC01      Modern Data to AI Ecosystem                        A+      9',
      'Semester III GPA: 8.92',
    ],
  },
  {
    id: 'modern_data_omitted',
    label: 'Selectable PDF — Modern Data omitted (conditional prompt)',
    description: 'All 10 core subjects parsed cleanly; triggers single confirmation for 25SSOC01.',
    method: 'PDF_TEXT',
    textLayerUsable: true,
    lines: [
      'PROVISIONAL RESULT — SEMESTER III',
      'Register No: 2503717673820007',
      'Name: Kavya Nair',
      '25DC12  Intelligent Systems  A+  9',
      '25DC13  Object Oriented Programming Using Java  A+  9',
      '25DC21  Intelligent Systems Laboratory  S  10',
      '25DC22  Object Oriented Programming Using Java Laboratory  S  10',
      '25DC32  Advanced Data Structures and',
      '        Design Techniques  A  8',
      '25DC33  Database Systems  A+  9',
      '25DC34  Computer Networks  A  8',
      '25DSM311  Business Statistics  B+  7',
      '25DSM321  Business Statistical Laboratory  S  10',
      '25MC21  Human Values and Professional Ethics  PRESENT',
      'GPA: 8.75',
    ],
  },
  {
    id: 'u_grade_and_ab',
    label: 'Edge case — U (Fail), AB status & unmatched course',
    description: 'Tests U support precedence, AB stored in Official_Status_Code, and unknown course preservation.',
    method: 'PDF_TEXT',
    textLayerUsable: true,
    lines: [
      'PROVISIONAL RESULT — SEMESTER III',
      'Register Number: 2503717673821042',
      'Student Name: Rohan Deshmukh',
      '25DC12  Intelligent Systems  B  6',
      '25DC13  Object Oriented Programming Using Java  U  0',
      '25DC21  Intelligent Systems Laboratory  A  8',
      '25DC22  Object Oriented Programming Using Java Laboratory  A  8',
      '25DC32  Advanced Data Structures and Design Techniques  C+  5.5',
      '25DC33  Database Systems  AB  -',
      '25DC34  Computer Networks  B+  7',
      '25DSM311  Business Statistics  C  5',
      '25DSM321  Business Statistical Laboratory  A  8',
      '25MC21  Human Values and Professional Ethics  PRESENT',
      '25SSOC01  Modern Data to AI Ecosystem  B  6.5',
      '25EXT99  Elective Seminar Workshop  A  8',
      'Semester GPA: 6.45',
    ],
  },
  {
    id: 'ocr_tricky_tokens',
    label: 'Scanned OCR — Faint +, "65" decimal trap & O/0 confusion',
    description: 'Demonstrates scoped course-code normalization, faint plus warning, and out-of-range decimal rejection.',
    method: 'TESSERACT',
    textLayerUsable: false,
    lines: [
      'PROVISIONAL RESULT SEM III',
      'Reg No: 2503717673821055',
      'Name: Meera Krishnan',
      '1  III  25DCl2  Intelligent Systems  4  A  8  PASS',
      '2  III  25DC13  OOP Using Java  3  B  65  PASS',
      '| 3 | III | 25DC21 | Intelligent Systems Lab | 2 | S | 10 | PASS |',
      '4.  25 DC22  OOP Using Java Lab  2  A +  8.0  PASS',
      '5  III  25DC32  Advanced Data Structures  4  B  6.5  PASS',
      '6  III  25DC33  Database Systems  3  C  5  PASS',
      '7  III  25DC34  Computer Networks  3  A  8  PASS',
      '8  III  25D5M311  Business Statistics  3  B+  7  PASS',
      '9  III  25DSM321  Business Statistical Lab  2  S  10  PASS',
      '10  III  25MC21  Human Values  0  PRESENT  PASS',
      'SGPA: 7.42   CGPA: 7.60',
    ],
  },
];

export function createEmptySubjectRows(subjectMaster: SubjectMasterRecord[]): EditableSubjectRow[] {
  return subjectMaster
    .filter((m) => m.activeForCollection)
    .map((m) => ({
      courseCode: m.courseCode,
      courseName: m.officialCourseName,
      courseType: m.courseType,
      resultStatus: m.courseType === 'HUMAN_VALUES' ? 'PRESENT' : '',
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
      explicitlyConfirmed: false,
    }));
}

/**
 * Narrowly scoped course-code normalization (Section 10.3).
 * Never runs globally across document text — only compares candidate code tokens
 * position-by-position against the official Subject_Master codes.
 */
export function matchCourseCodeScoped(
  rawToken: string,
  knownCodes: string[]
): { matched: string | null; ambiguous: boolean; normalized: string } {
  const cleaned = rawToken.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned || cleaned.length < 5 || cleaned.length > 10) {
    return { matched: null, ambiguous: false, normalized: cleaned };
  }
  if (knownCodes.includes(cleaned)) {
    return { matched: cleaned, ambiguous: false, normalized: cleaned };
  }

  const matches: string[] = [];
  const equivalentChar = (ocrCh: string, targetCh: string): boolean => {
    if (ocrCh === targetCh) return true;
    const groups: Array<[string, string]> = [
      ['O', '0'],
      ['I', '1'],
      ['L', '1'],
      ['S', '5'],
      ['Z', '2'],
      ['B', '8'],
      ['G', '6'],
      ['Q', '0'],
    ];
    return groups.some(([a, b]) => (ocrCh === a && targetCh === b) || (ocrCh === b && targetCh === a));
  };

  for (const code of knownCodes) {
    if (code.length !== cleaned.length) continue;
    let diffs = 0;
    let ok = true;
    for (let i = 0; i < code.length; i++) {
      if (cleaned[i] !== code[i]) {
        if (!equivalentChar(cleaned[i], code[i])) {
          ok = false;
          break;
        }
        diffs++;
      }
    }
    if (ok && diffs > 0 && diffs <= 2) {
      matches.push(code);
    }
  }

  if (matches.length === 1) {
    return { matched: matches[0], ambiguous: false, normalized: matches[0] };
  }
  if (matches.length > 1) {
    return { matched: null, ambiguous: true, normalized: cleaned };
  }
  return { matched: null, ambiguous: false, normalized: cleaned };
}

/**
 * Strips OCR border noise and glued serial prefixes (e.g. `|25DC12|`, `1.25DC12`, `25DC12:`)
 * solely for candidate course-code inspection.
 */
function cleanCodeCandidate(raw: string): string {
  let s = raw.trim().replace(/^[|¦│┃[\](){},;:*~#"'`]+|[|¦│┃[\](){},;:*~#"'`.]+$/g, '');
  // Strip glued serial prefix such as "1.25DC12", "02)25DC12", "3-25DC12"
  const serialPrefix = s.match(/^\d{1,2}[.)\-/]+([A-Z0-9]{5,10})$/i);
  if (serialPrefix) {
    s = serialPrefix[1];
  }
  return s;
}

/**
 * Conservative check for unknown course codes (for Unmatched_Courses preservation).
 * Excludes register numbers (all digits), years (2026), and plain English words.
 */
function looksLikeUnmatchedCourseCode(raw: string): boolean {
  const cleaned = cleanCodeCandidate(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 6 || cleaned.length > 10) return false;
  if (!/^[12][0-9]/.test(cleaned)) return false;
  // Must have at least 2 letters and at least 2 more digits after the year prefix
  const rest = cleaned.slice(2);
  const letterCount = (rest.match(/[A-Z]/g) || []).length;
  const digitCount = (rest.match(/[0-9]/g) || []).length;
  if (letterCount < 2 || digitCount < 2) return false;
  // Avoid matching month-year tokens like "2026NOV"
  if (/^20\d{2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)/.test(cleaned)) return false;
  return /^[12][0-9][A-Z]{2,5}[0-9]{2,4}[A-Z]?$/.test(cleaned);
}

interface CodeAnchorHit {
  rawCode: string;
  matchedCode: string | null;
  ambiguous: boolean;
  normalizedCode: string;
  startTokenIdx: number;
  endTokenIdx: number; // exclusive
  rawTokens: string[];
}

/**
 * Scans EVERY token in a line (plus 2-token and 3-token adjacent joins like "25 DC12" or "25 DC 12")
 * so leading Serial No., Semester ("III"), or OCR border ("|") tokens never hide a subject row.
 */
function findCourseCodeAnchor(line: string, knownCodes: string[]): CodeAnchorHit | null {
  const normalizedLine = line.replace(/[|¦│┃]/g, ' | ');
  const rawTokens = normalizedLine.split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) return null;

  // Pass 1: prioritize exact / scoped matches to official Subject_Master codes
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (tok === '|') continue;

    // 1-token match
    const c1 = cleanCodeCandidate(tok);
    if (c1) {
      const m1 = matchCourseCodeScoped(c1, knownCodes);
      if (m1.matched) {
        return {
          rawCode: c1,
          matchedCode: m1.matched,
          ambiguous: false,
          normalizedCode: m1.normalized,
          startTokenIdx: i,
          endTokenIdx: i + 1,
          rawTokens,
        };
      }
    }

    // 2-token join match (e.g. "25" + "DC12", "25DC" + "12", "25DSM" + "311")
    if (i + 1 < rawTokens.length && rawTokens[i + 1] !== '|') {
      const c2a = cleanCodeCandidate(tok);
      const c2b = cleanCodeCandidate(rawTokens[i + 1]);
      if (c2a && c2b && /^[A-Z0-9]+$/i.test(c2a) && /^[A-Z0-9]+$/i.test(c2b)) {
        const joined = `${c2a}${c2b}`;
        if (joined.length >= 5 && joined.length <= 10 && /[A-Z]/i.test(joined) && /\d/.test(joined)) {
          const m2 = matchCourseCodeScoped(joined, knownCodes);
          if (m2.matched) {
            return {
              rawCode: `${c2a} ${c2b}`,
              matchedCode: m2.matched,
              ambiguous: false,
              normalizedCode: m2.normalized,
              startTokenIdx: i,
              endTokenIdx: i + 2,
              rawTokens,
            };
          }
        }
      }
    }

    // 3-token join match (e.g. "25" + "DC" + "12", "25" + "DSM" + "311")
    if (
      i + 2 < rawTokens.length &&
      rawTokens[i + 1] !== '|' &&
      rawTokens[i + 2] !== '|'
    ) {
      const a = cleanCodeCandidate(tok);
      const b = cleanCodeCandidate(rawTokens[i + 1]);
      const c = cleanCodeCandidate(rawTokens[i + 2]);
      if (
        a && b && c &&
        /^[A-Z0-9]+$/i.test(a) && /^[A-Z0-9]+$/i.test(b) && /^[A-Z0-9]+$/i.test(c)
      ) {
        const joined = `${a}${b}${c}`;
        if (joined.length >= 6 && joined.length <= 10 && /[A-Z]/i.test(joined) && /\d/.test(joined)) {
          const m3 = matchCourseCodeScoped(joined, knownCodes);
          if (m3.matched) {
            return {
              rawCode: `${a} ${b} ${c}`,
              matchedCode: m3.matched,
              ambiguous: false,
              normalizedCode: m3.normalized,
              startTokenIdx: i,
              endTokenIdx: i + 3,
              rawTokens,
            };
          }
        }
      }
    }
  }

  // Pass 2: check for ambiguous or unknown course codes (never confuses register numbers or years)
  // Skip lines that look like document metadata (Register No, Name, GPA, headers)
  if (/^(?:register|reg\.?\s*no|student\s+name|candidate\s+name|semester|provisional|sgpa|cgpa|gpa|course\s+code|page\s+\d)/i.test(line.trim())) {
    return null;
  }

  for (let i = 0; i < rawTokens.length; i++) {
    const c1 = cleanCodeCandidate(rawTokens[i]);
    if (!c1 || rawTokens[i] === '|') continue;
    const m1 = matchCourseCodeScoped(c1, knownCodes);
    if (m1.ambiguous) {
      return {
        rawCode: c1,
        matchedCode: null,
        ambiguous: true,
        normalizedCode: m1.normalized,
        startTokenIdx: i,
        endTokenIdx: i + 1,
        rawTokens,
      };
    }
    if (looksLikeUnmatchedCourseCode(c1)) {
      // Only treat as an unmatched course line if there is at least one other token after it
      if (i + 1 < rawTokens.length) {
        return {
          rawCode: c1,
          matchedCode: null,
          ambiguous: false,
          normalizedCode: c1.toUpperCase().replace(/[^A-Z0-9]/g, ''),
          startTokenIdx: i,
          endTokenIdx: i + 1,
          rawTokens,
        };
      }
    }
  }

  return null;
}

const IGNORABLE_RESULT_TOKENS = new Set([
  'PASS', 'PASSED', 'FAIL', 'FAILED', 'P', 'F',
  'COMPL', 'COMPLETED', 'COMP', 'CLR', 'CLEAR', 'CLEARED',
  'RESULT', 'STATUS', 'NA', 'N/A', 'NIL',
  'CREDIT', 'CREDITS', 'CR', 'PT', 'PTS',
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'SEPT', 'OCT', 'NOV', 'DEC',
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
  'SEM', 'SEMESTER', 'III',
]);

function isIgnorableTrailingToken(tok: string): boolean {
  const up = tok.toUpperCase();
  if (IGNORABLE_RESULT_TOKENS.has(up)) return true;
  if (/^(?:19|20)\d{2}$/.test(up)) return true; // Year like 2026
  if (/^(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[/\-\s]*20?\d{2}$/.test(up)) return true;
  if (/^(?:NOV\/DEC|APR\/MAY|MAY\/JUN|DEC\/JAN)$/.test(up)) return true;
  if (/^[-—–_]+$/.test(up)) return true;
  return false;
}

function isBorderOrDash(tok: string): boolean {
  return /^[|¦│┃[\](){}_—–\-]+$/.test(tok);
}

/**
 * Cleans OCR punctuation from a row's tokens (preserving decimals like 6.5 / 9.0)
 * and merges split grade plus signs like `["A", "+"]` -> `["A+"]`.
 */
function normalizeRowTokens(rawText: string): string[] {
  const spaced = rawText.replace(/[|¦│┃[\]{}"'`]/g, ' ');
  const parts = spaced
    .split(/\s+/)
    .map((t) =>
      t
        .replace(/＋/g, '+')
        .replace(/﹢/g, '+')
        .replace(/^[,;:()~*#]+/, '')
        .replace(/[,;:()~*#.]+$/, '')
        .trim()
    )
    .filter(Boolean);

  const merged: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    const up = cur.toUpperCase();
    const next = parts[i + 1];
    if ((up === 'A' || up === 'B' || up === 'C') && next === '+') {
      merged.push(`${up}+`);
      i++;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

function parseGradeToken(token: string): { grade?: GradeValue; faintPlusWarning?: boolean } {
  const up = token.toUpperCase().trim().replace(/＋/g, '+').replace(/\*$/, '');
  if ((APPROVED_GRADES as string[]).includes(up)) {
    const faintPlus = up === 'A' || up === 'B' || up === 'C';
    return { grade: up as GradeValue, faintPlusWarning: faintPlus };
  }
  return {};
}

function parseStatusToken(
  token: string,
  forHumanValues: boolean
): { status?: ResultStatus; officialCode?: string } {
  const up = token.toUpperCase().trim();
  if (forHumanValues && (up === 'PRESENT' || up === 'P' || up === 'PASS' || up === 'PASSED' || up === 'COMPLETED' || up === 'COMP')) {
    return { status: 'PRESENT' };
  }
  if (up === 'PRESENT') {
    return { status: 'PRESENT' };
  }
  if (up === 'AB' || up === 'ABSENT' || up === 'ABS') {
    return { status: 'ABSENT', officialCode: 'AB' };
  }
  if (up === 'W' || up === 'WITHDREW' || up === 'WD' || up === 'WITHDRAWN') {
    return { status: 'WITHDREW', officialCode: 'W' };
  }
  if (up === 'RA' || up === 'WH' || up === 'SA' || up === 'MP' || up === 'WH1' || up === 'WH2') {
    return { status: 'OTHER_OFFICIAL_STATUS', officialCode: up };
  }
  return {};
}

function isNumericToken(tok: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(tok);
}

interface ParsedRowResult {
  detectedGrade: string;
  detectedStatus: ResultStatus | '';
  detectedOfficialCode: string;
  detectedGp: string;
  outOfRangeGpRaw: string;
  faintPlus: boolean;
}

/**
 * Extracts Grade / Status / Grade Point from the tokens following a course code.
 * Handles trailing columns (PASS/FAIL, Credits, Month/Year), split "+", GP-before-Grade,
 * pipe borders, and preserves out-of-range traps (e.g. "B 65") without auto-correcting.
 */
function extractResultFromTokens(
  rawText: string,
  isHumanValues: boolean
): ParsedRowResult {
  const tokens = normalizeRowTokens(rawText);

  if (isHumanValues) {
    // Check right-to-left for PRESENT / PASS / COMPLETED / AB / W / RA
    for (let i = tokens.length - 1; i >= 0; i--) {
      const st = parseStatusToken(tokens[i], true);
      if (st.status) {
        return {
          detectedGrade: '',
          detectedStatus: st.status,
          detectedOfficialCode: st.officialCode || '',
          detectedGp: '',
          outOfRangeGpRaw: '',
          faintPlus: false,
        };
      }
    }
    return {
      detectedGrade: '',
      detectedStatus: 'PRESENT',
      detectedOfficialCode: '',
      detectedGp: '',
      outOfRangeGpRaw: '',
      faintPlus: false,
    };
  }

  // Strip trailing ignorable result/month/border tokens (PASS, FAIL, NOV 2026, -)
  // so they never block finding Grade & Grade Point immediately to their left!
  const trimmed = [...tokens];
  while (trimmed.length > 0 && (isBorderOrDash(trimmed[trimmed.length - 1]) || isIgnorableTrailingToken(trimmed[trimmed.length - 1]))) {
    trimmed.pop();
  }

  // Work primarily within the result tail (last 8 tokens) so words like "C" in "Programming in C"
  // or "3" in "Part 3" cannot overshadow the actual result columns.
  const searchStart = Math.max(0, trimmed.length - 8);

  // 1) Look for the rightmost approved Grade token (S, A+, A, B+, B, C+, C, U)
  let gradeIdx = -1;
  let gradeHit: { grade?: GradeValue; faintPlusWarning?: boolean } = {};
  for (let i = trimmed.length - 1; i >= searchStart; i--) {
    const tok = trimmed[i];
    if (isBorderOrDash(tok)) continue;
    const g = parseGradeToken(tok);
    if (g.grade) {
      gradeIdx = i;
      gradeHit = g;
      break;
    }
  }

  if (gradeIdx !== -1 && gradeHit.grade) {
    let detectedGp = '';
    let outOfRangeGpRaw = '';

    // Prefer a numeric token immediately to the RIGHT of the grade (standard: "A+  9" or "B  65" or "A+  9  4")
    const rightTok = trimmed[gradeIdx + 1];
    if (rightTok && isNumericToken(rightTok)) {
      const check = parseAcademicDecimal(rightTok);
      if (check.valid) {
        detectedGp = rightTok;
      } else {
        outOfRangeGpRaw = rightTok;
      }
    } else {
      // Otherwise check immediately to the LEFT of the grade (supports GP-before-Grade: "9  A+")
      const leftTok = trimmed[gradeIdx - 1];
      if (leftTok && isNumericToken(leftTok)) {
        const check = parseAcademicDecimal(leftTok);
        if (check.valid) {
          detectedGp = leftTok;
        } else if (!/^(?:19|20)\d{2}$/.test(leftTok)) {
          // Only treat large left-side number as out-of-range GP when no earlier marks columns look present
          const numericCountBefore = trimmed.slice(searchStart, gradeIdx).filter(isNumericToken).length;
          if (numericCountBefore === 1 && Number(leftTok) <= 100) {
            outOfRangeGpRaw = leftTok;
          }
        }
      }
    }

    return {
      detectedGrade: gradeHit.grade,
      detectedStatus: '',
      detectedOfficialCode: '',
      detectedGp,
      outOfRangeGpRaw,
      faintPlus: Boolean(gradeHit.faintPlusWarning),
    };
  }

  // 2) No approved grade found — check for official non-grade status (AB, W, RA, WH, SA)
  for (let i = trimmed.length - 1; i >= searchStart; i--) {
    const tok = trimmed[i];
    if (isBorderOrDash(tok)) continue;
    const st = parseStatusToken(tok, false);
    if (st.status) {
      return {
        detectedGrade: '',
        detectedStatus: st.status,
        detectedOfficialCode: st.officialCode || '',
        detectedGp: '',
        outOfRangeGpRaw: '',
        faintPlus: false,
      };
    }
  }

  // 3) Fallback: if only a numeric grade point survived OCR without the letter grade
  for (let i = trimmed.length - 1; i >= searchStart; i--) {
    const tok = trimmed[i];
    if (!isNumericToken(tok) || /^(?:19|20)\d{2}$/.test(tok)) continue;
    const check = parseAcademicDecimal(tok);
    if (check.valid) {
      return {
        detectedGrade: '',
        detectedStatus: '',
        detectedOfficialCode: '',
        detectedGp: tok,
        outOfRangeGpRaw: '',
        faintPlus: false,
      };
    }
    if (Number(tok) <= 100) {
      return {
        detectedGrade: '',
        detectedStatus: '',
        detectedOfficialCode: '',
        detectedGp: '',
        outOfRangeGpRaw: tok,
        faintPlus: false,
      };
    }
  }

  return {
    detectedGrade: '',
    detectedStatus: '',
    detectedOfficialCode: '',
    detectedGp: '',
    outOfRangeGpRaw: '',
    faintPlus: false,
  };
}

interface ColumnLayout {
  headerY: number;
  gradeX?: number;
  gpX?: number;
  creditsX?: number;
  resultX?: number;
}

/**
 * Detects PDF.js table header column X positions so Grade & Grade Point
 * can be extracted by exact horizontal alignment when a header row exists.
 */
function detectColumnLayout(rows: VisualRow[]): Map<number, ColumnLayout> {
  const byPage = new Map<number, ColumnLayout>();

  for (const row of rows) {
    if (byPage.has(row.page)) continue;
    const upper = row.text.toUpperCase();
    const hasCodeWord = /\b(CODE|SUB|SUBJECT|COURSE)\b/.test(upper);
    const hasGradeWord = /\b(GRADE|GRD|LG|LETTER)\b/.test(upper);
    if (!hasCodeWord || !hasGradeWord) continue;

    // Normalize tokens with center X coordinates
    const toks = row.tokens.map((t) => ({
      text: t.text.toUpperCase().replace(/[^A-Z0-9./]/g, ''),
      cx: t.x + (t.width || 0) / 2,
      x: t.x,
      width: t.width || 0,
    }));

    const layout: ColumnLayout = { headerY: row.y };
    const used = new Set<number>();

    // First look for combined header tokens like "GRADE POINT" / "GR PT" / "GP"
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].text;
      const next = toks[i + 1]?.text || '';

      if ((t === 'GRADE' || t === 'GR' || t === 'GR.' || t === 'GRD') && (next.startsWith('POINT') || next === 'PT' || next === 'PT.' || next === 'PTS')) {
        layout.gpX = (toks[i].cx + toks[i + 1].cx) / 2;
        used.add(i);
        used.add(i + 1);
        continue;
      }
      if (t === 'GP' || t === 'G.P.' || t === 'G.P' || t === 'GR.PT.' || t === 'GR.PT' || t === 'GRADEPOINT' || t === 'POINTS' || t === 'POINT') {
        layout.gpX = toks[i].cx;
        used.add(i);
        continue;
      }
      if (t === 'CREDIT' || t === 'CREDITS' || t === 'CR' || t === 'CR.' || t === 'CRED') {
        layout.creditsX = toks[i].cx;
        used.add(i);
        continue;
      }
      if (t === 'RESULT' || t === 'STATUS' || t === 'REMARK' || t === 'REMARKS' || t === 'RES') {
        layout.resultX = toks[i].cx;
        used.add(i);
        continue;
      }
    }

    // Then locate standalone GRADE column (ignoring the word GRADE inside "GRADE POINT")
    for (let i = 0; i < toks.length; i++) {
      if (used.has(i)) continue;
      const t = toks[i].text;
      if (t === 'GRADE' || t === 'GRD' || t === 'LG' || t === 'LETTER') {
        layout.gradeX = toks[i].cx;
        used.add(i);
        break;
      }
    }

    if (layout.gradeX !== undefined || layout.gpX !== undefined) {
      byPage.set(row.page, layout);
    }
  }

  return byPage;
}

/**
 * Extracts Grade/GP directly from PositionedToken[] using detected header X-centers.
 * Falls back gracefully whenever a column isn't cleanly populated.
 */
function extractResultByColumns(
  tokens: PositionedToken[],
  layout: ColumnLayout,
  isHumanValues: boolean
): Partial<ParsedRowResult> | null {
  if (!tokens.length || (layout.gradeX === undefined && layout.gpX === undefined)) {
    return null;
  }

  const colCenters = [layout.gradeX, layout.gpX, layout.creditsX, layout.resultX].filter(
    (v): v is number => v !== undefined
  );
  // Estimate column half-width from nearest spacing between headers (safe clamped fallback)
  let minSpacing = 60;
  for (let i = 0; i < colCenters.length; i++) {
    for (let j = i + 1; j < colCenters.length; j++) {
      const diff = Math.abs(colCenters[i] - colCenters[j]);
      if (diff > 10 && diff < minSpacing) {
        minSpacing = diff;
      }
    }
  }
  const tol = Math.max(22, Math.min(55, minSpacing * 0.55));

  const tokensNearX = (targetX: number) =>
    tokens
      .map((t) => ({ t, dist: Math.abs(t.x + (t.width || 0) / 2 - targetX) }))
      .filter((item) => item.dist <= tol)
      .sort((a, b) => a.t.x - b.t.x)
      .map((item) => item.t.text);

  const out: Partial<ParsedRowResult> = {};

  if (layout.gradeX !== undefined) {
    const joined = normalizeRowTokens(tokensNearX(layout.gradeX).join(' ')).join('');
    if (isHumanValues) {
      const st = parseStatusToken(joined, true);
      if (st.status) {
        out.detectedStatus = st.status;
        out.detectedOfficialCode = st.officialCode || '';
      }
    } else {
      const g = parseGradeToken(joined);
      if (g.grade) {
        out.detectedGrade = g.grade;
        out.faintPlus = Boolean(g.faintPlusWarning);
      } else {
        const st = parseStatusToken(joined, false);
        if (st.status) {
          out.detectedStatus = st.status;
          out.detectedOfficialCode = st.officialCode || '';
        }
      }
    }
  }

  if (!isHumanValues && layout.gpX !== undefined && !out.detectedStatus) {
    const gpRawTokens = normalizeRowTokens(tokensNearX(layout.gpX).join(' '));
    const numTok = gpRawTokens.find(isNumericToken);
    if (numTok) {
      const check = parseAcademicDecimal(numTok);
      if (check.valid) {
        out.detectedGp = numTok;
      } else {
        out.outOfRangeGpRaw = numTok;
      }
    }
  }

  if (out.detectedGrade || out.detectedGp || out.outOfRangeGpRaw || out.detectedStatus) {
    return out;
  }
  return null;
}

/**
 * Parses visual rows (from PDF.js coordinate grouping, Tesseract lines, or sample tester)
 * into structured editable review state with full uncertainty warnings.
 */
export function parseVisualLines(params: {
  sourceLabel: string;
  lines: Array<{ text: string; page: number; confidence?: number }>;
  visualRows?: VisualRow[];
  subjectMaster: SubjectMasterRecord[];
  method: ExtractionMethod;
  textLayerUsable: boolean;
  pageCount: number;
}): ExtractedDocumentResult {
  const knownCodes = params.subjectMaster.filter((m) => m.activeForCollection).map((m) => m.courseCode);
  const rows = createEmptySubjectRows(params.subjectMaster);
  const rowByCode = new Map(rows.map((r) => [r.courseCode, r]));
  const unmatchedCourses: ExtractedDocumentResult['unmatchedCourses'] = [];
  const warnings: string[] = [];

  const columnLayouts = params.visualRows ? detectColumnLayout(params.visualRows) : new Map<number, ColumnLayout>();

  let extractedName = '';
  let extractedNameConfidence = '';
  let extractedRegisterNumber = '';
  let extractedRegisterConfidence = '';
  let extractedGpa = '';
  let extractedGpaRaw = '';
  let extractedGpaConfidence = '';

  // Group lines into logical blocks anchored by course codes (handles wrapped course names)
  interface Block {
    rawCode: string;
    matchedCode: string | null;
    ambiguous: boolean;
    normalizedCode: string;
    page: number;
    y?: number;
    text: string;
    positionedTokens: PositionedToken[];
    confidence?: number;
  }

  const blocks: Block[] = [];
  let activeBlock: Block | null = null;

  const sourceEntries = params.visualRows
    ? params.visualRows.map((vr) => ({
        text: vr.text,
        page: vr.page,
        y: vr.y,
        tokens: vr.tokens,
        confidence: vr.confidence,
      }))
    : params.lines.map((l) => ({
        text: l.text,
        page: l.page,
        y: undefined as number | undefined,
        tokens: [] as PositionedToken[],
        confidence: l.confidence,
      }));

  for (const lineObj of sourceEntries) {
    const line = lineObj.text.trim();
    if (!line) continue;

    // Extract Register Number (always as string — never parsed as Number!)
    if (!extractedRegisterNumber) {
      const regMatch = line.match(/(?:register|reg\.?)\s*(?:no\.?|number)?\s*[:\-]?\s*([0-9]{8,20})/i);
      if (regMatch) {
        extractedRegisterNumber = normalizeRegisterString(regMatch[1]);
        extractedRegisterConfidence = lineObj.confidence ? `${Math.round(lineObj.confidence)}%` : params.method === 'PDF_TEXT' ? 'text' : '';
      } else {
        // Fallback for standalone 12-18 digit register numbers starting with "25" (cohort prefix).
        // Constrained to avoid misclassifying arbitrary long numbers (e.g. phone/date/reference IDs).
        const standaloneReg = line.match(/\b(25\d{10,16})\b/);
        if (standaloneReg) {
          extractedRegisterNumber = normalizeRegisterString(standaloneReg[1]);
          extractedRegisterConfidence = lineObj.confidence ? `${Math.round(lineObj.confidence)}%` : params.method === 'PDF_TEXT' ? 'text' : '';
        }
      }
    }

    // Extract Student Name
    if (!extractedName) {
      const nameMatch = line.match(/(?:student\s+name|candidate\s+name|^name)\s*[:\-]\s*(.+)/i);
      if (nameMatch) {
        extractedName = nameMatch[1].replace(/\s{2,}.*$/, '').trim();
        extractedNameConfidence = lineObj.confidence ? `${Math.round(lineObj.confidence)}%` : params.method === 'PDF_TEXT' ? 'text' : '';
      }
    }

    // Extract Semester GPA (allow SGPA/GPA even on the same line as CGPA, but never match CUMULATIVE GPA / CGPA!)
    const gpaRegex = /\b(?:semester\s*(?:iii|3)?\s*)?(?:sgpa|gpa)\b\s*[:\-=]?\s*([0-9]+(?:\.[0-9]+)?)/gi;
    let gpaMatch: RegExpExecArray | null = null;
    for (const candidate of line.matchAll(gpaRegex)) {
      const before = line.slice(0, candidate.index ?? 0);
      if (/\bcumulative(?:\s+grade\s+point\s+average|\s+semester)?\s*$/i.test(before)) continue;
      gpaMatch = candidate;
      break;
    }
    if (gpaMatch) {
      extractedGpaRaw = gpaMatch[1];
      const check = parseAcademicDecimal(gpaMatch[1]);
      if (check.valid) {
        extractedGpa = gpaMatch[1];
      } else {
        extractedGpa = '';
        warnings.push(`Extracted GPA "${gpaMatch[1]}" is outside 0.00–10.00 and was not auto-corrected. Please enter the verified GPA.`);
      }
      extractedGpaConfidence = lineObj.confidence ? `${Math.round(lineObj.confidence)}%` : params.method === 'PDF_TEXT' ? 'text' : '';
      if (activeBlock) {
        blocks.push(activeBlock);
        activeBlock = null;
      }
      continue;
    }

    // Scan entire line for a course-code anchor (handles leading S.No, Sem, borders, split codes)
    const hit = findCourseCodeAnchor(line, knownCodes);
    if (hit) {
      if (activeBlock) blocks.push(activeBlock);
      const afterCodeText = hit.rawTokens.slice(hit.endTokenIdx).join(' ').trim();
      activeBlock = {
        rawCode: hit.rawCode,
        matchedCode: hit.matchedCode,
        ambiguous: hit.ambiguous,
        normalizedCode: hit.normalizedCode,
        page: lineObj.page,
        y: lineObj.y,
        text: afterCodeText,
        positionedTokens: lineObj.tokens,
        confidence: lineObj.confidence,
      };
    } else if (activeBlock) {
      // Stop stitching on clear header/footer/summary markers
      if (/^(?:course\s+code|subject\s+code|s\.?\s*no|page\s+\d|disclaimer|note\s*:|controller\s+of|cgpa\b|total\s+credits|date\s*:|published)/i.test(line)) {
        blocks.push(activeBlock);
        activeBlock = null;
      } else {
        activeBlock.text = `${activeBlock.text} ${line}`.trim();
        if (lineObj.tokens.length > 0) {
          activeBlock.positionedTokens = [...activeBlock.positionedTokens, ...lineObj.tokens];
        }
      }
    }
  }
  if (activeBlock) blocks.push(activeBlock);

  // Process each anchored course block
  for (const block of blocks) {
    const targetRow = block.matchedCode ? rowByCode.get(block.matchedCode) : undefined;
    const isHumanValues = targetRow?.courseType === 'HUMAN_VALUES';

    // Try PDF.js column-header alignment first if available for this page & row is below header
    let parsed = extractResultFromTokens(block.text, Boolean(isHumanValues));
    const pageLayout = columnLayouts.get(block.page);
    if (
      pageLayout &&
      block.positionedTokens.length > 0 &&
      (block.y === undefined || block.y < pageLayout.headerY)
    ) {
      const colResult = extractResultByColumns(block.positionedTokens, pageLayout, Boolean(isHumanValues));
      if (colResult) {
        parsed = {
          detectedGrade: colResult.detectedGrade ?? parsed.detectedGrade,
          detectedStatus: colResult.detectedStatus ?? parsed.detectedStatus,
          detectedOfficialCode: colResult.detectedOfficialCode ?? parsed.detectedOfficialCode,
          detectedGp: colResult.detectedGp ?? (colResult.outOfRangeGpRaw ? '' : parsed.detectedGp),
          outOfRangeGpRaw: colResult.outOfRangeGpRaw ?? (colResult.detectedGp ? '' : parsed.outOfRangeGpRaw),
          faintPlus: colResult.detectedGrade ? Boolean(colResult.faintPlus) : parsed.faintPlus,
        };
      }
    }

    if (targetRow) {
      // Avoid overwriting a previously populated detection with an empty duplicate footer mention
      if (targetRow.detectedInDoc && !parsed.detectedGrade && !parsed.detectedGp && !parsed.detectedStatus) {
        continue;
      }

      targetRow.detectedInDoc = true;
      targetRow.ocrRawCode = block.rawCode;
      targetRow.extractionMethod = params.method;
      targetRow.ocrConfidence = block.confidence
        ? `${Math.round(block.confidence)}%`
        : params.method === 'PDF_TEXT'
          ? 'text'
          : 'ocr';

      const reasons: string[] = [];
      const rowHasAsterisk = /\*/.test(block.text);
      if (rowHasAsterisk) {
        targetRow.hasFootnoteAsterisk = true;
        reasons.push('Footnote marker "*" detected on this line — check the official legend on your provisional PDF.');
      }
      const compactRaw = block.rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (compactRaw !== block.matchedCode) {
        reasons.push(`Code normalized from "${block.rawCode}" to "${block.matchedCode}" — confirm course.`);
      }

      if (targetRow.courseType === 'HUMAN_VALUES') {
        targetRow.resultStatus =
          parsed.detectedStatus &&
          ['PRESENT', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'].includes(parsed.detectedStatus)
            ? parsed.detectedStatus
            : 'PRESENT';
        targetRow.officialStatusCode = parsed.detectedOfficialCode;
        targetRow.ocrGrade = '';
        targetRow.ocrGradePoint = '';
        targetRow.verifiedGrade = '';
        targetRow.verifiedGradePoint = '';
      } else {
        if (
          parsed.detectedStatus === 'ABSENT' ||
          parsed.detectedStatus === 'WITHDREW' ||
          parsed.detectedStatus === 'OTHER_OFFICIAL_STATUS'
        ) {
          targetRow.resultStatus = parsed.detectedStatus;
          targetRow.officialStatusCode = parsed.detectedOfficialCode;
          targetRow.verifiedGrade = '';
          targetRow.verifiedGradePoint = '';
          targetRow.ocrGrade = parsed.detectedOfficialCode || parsed.detectedStatus;
          targetRow.ocrGradePoint = '';
        } else {
          targetRow.resultStatus = targetRow.courseType === 'OPTIONAL' ? 'ATTENDED' : 'GRADED';
          targetRow.ocrGrade = parsed.detectedGrade;
          targetRow.verifiedGrade = parsed.detectedGrade;
          targetRow.ocrGradePoint = parsed.outOfRangeGpRaw || parsed.detectedGp;
          targetRow.verifiedGradePoint = parsed.detectedGp;

          if (parsed.outOfRangeGpRaw) {
            reasons.push(`Extracted grade point "${parsed.outOfRangeGpRaw}" is outside 0.00–10.00 (not auto-corrected).`);
          }
          if (
            parsed.faintPlus &&
            (params.method === 'TESSERACT' ||
              parsed.detectedGrade === 'A' ||
              parsed.detectedGrade === 'B' ||
              parsed.detectedGrade === 'C')
          ) {
            reasons.push(
              `Verify whether "${parsed.detectedGrade}" has a faint "+" sign (${parsed.detectedGrade}+) on your marksheet.`
            );
          }
          if (!parsed.detectedGrade || (!parsed.detectedGp && !parsed.outOfRangeGpRaw)) {
            reasons.push('Result appears incomplete — verify and enter missing grade/grade point.');
          }
        }
      }

      if (reasons.length > 0) {
        targetRow.lowConfidenceReason = reasons.join(' ');
      }
    } else {
      // Preserve unknown / ambiguous course codes in Unmatched_Courses
      const cleanTokens = normalizeRowTokens(block.text);
      const nameGuess = cleanTokens
        .filter((t) => !isIgnorableTrailingToken(t) && !isBorderOrDash(t))
        .slice(0, Math.max(0, cleanTokens.length - 2))
        .join(' ')
        .slice(0, 180);
      unmatchedCourses.push({
        rawCourseCode: block.rawCode.slice(0, 64),
        normalizedCourseCode: block.normalizedCode.slice(0, 64),
        rawCourseName: nameGuess,
        rawGrade: parsed.detectedGrade || parsed.detectedOfficialCode || '',
        rawGradePoint: parsed.outOfRangeGpRaw || parsed.detectedGp || '',
        pageNumber: block.page,
        extractionMethod: params.method,
        confidence: block.confidence ? `${Math.round(block.confidence)}%` : '',
      });
      warnings.push(
        block.ambiguous
          ? `Ambiguous course code "${block.rawCode}" preserved in Unmatched Courses for review.`
          : `Possible elective, arrear, or unmatched course "${block.rawCode}" preserved in Unmatched Courses for review.`
      );
    }
  }

  // Flag missing core 10 subjects
  const otherTenCodes = rows.filter((r) => r.courseType !== 'OPTIONAL');
  const foundOtherTenCount = otherTenCodes.filter((r) => r.detectedInDoc).length;
  const otherTenCoursesFoundReliably = params.textLayerUsable && foundOtherTenCount === otherTenCodes.length;

  for (const r of otherTenCodes) {
    if (!r.detectedInDoc) {
      r.lowConfidenceReason =
        r.courseType === 'HUMAN_VALUES'
          ? 'Defaulted to PRESENT — verify against marksheet.'
          : 'Course not detected in document — enter grade and grade point manually.';
    }
  }

  const modernDataRow = rowByCode.get('25SSOC01');
  if (modernDataRow && !modernDataRow.detectedInDoc) {
    modernDataRow.resultStatus = '';
    modernDataRow.lowConfidenceReason = otherTenCoursesFoundReliably
      ? 'Not detected in text layer. Confirm explicitly if Modern Data is not listed on your marksheet.'
      : 'Document is scanned or incomplete — do not assume non-attendance. Select Attended or confirm Not Listed.';
  }

  if (foundOtherTenCount === 0) {
    warnings.unshift(
      'No configured course codes matched in the extracted text. You can add detected courses directly into your result list below, expand "View raw extracted text", or enter subjects manually.'
    );
  }

  if (unmatchedCourses.length > 0 && !warnings.some((w) => w.includes('Unmatched'))) {
    warnings.push(`${unmatchedCourses.length} unmatched course row(s) preserved for review.`);
  }

  const hasAsteriskFootnote = rows.some((r) => Boolean(r.hasFootnoteAsterisk));
  if (hasAsteriskFootnote) {
    warnings.push('One or more course rows contain an official "*" marker — verify its meaning against the provisional result legend.');
  }

  return {
    sourceLabel: params.sourceLabel,
    method: params.method,
    pageCount: params.pageCount,
    textLayerUsable: params.textLayerUsable,
    otherTenCoursesFoundReliably,
    extractedName,
    extractedNameConfidence,
    extractedRegisterNumber,
    extractedRegisterConfidence,
    extractedGpa,
    extractedGpaRaw,
    extractedGpaConfidence,
    subjects: rows,
    unmatchedCourses,
    warnings,
    rawLinesPreview: sourceEntries.slice(0, 80).map((l) => l.text),
    hasAsteriskFootnote,
  };
}

/**
 * Coordinate-aware PDF.js row grouping by Y-tolerance (average row Y) + X sorting.
 */
export function groupTokensIntoVisualRows(tokens: PositionedToken[]): VisualRow[] {
  const byPage = new Map<number, PositionedToken[]>();
  for (const t of tokens) {
    if (!byPage.has(t.page)) byPage.set(t.page, []);
    byPage.get(t.page)!.push(t);
  }

  const visualRows: VisualRow[] = [];
  for (const [page, pageTokens] of byPage.entries()) {
    const sorted = [...pageTokens].sort((a, b) => b.y - a.y || a.x - b.x);
    const groups: Array<{ sumY: number; tokens: PositionedToken[] }> = [];

    for (const tok of sorted) {
      const tol = Math.max(5, Math.min(12, (tok.height || 10) * 0.7));
      const existing = groups.find((g) => Math.abs(g.sumY / g.tokens.length - tok.y) <= tol);
      if (existing) {
        existing.tokens.push(tok);
        existing.sumY += tok.y;
      } else {
        groups.push({ sumY: tok.y, tokens: [tok] });
      }
    }

    for (const g of groups) {
      const rowSorted = g.tokens.sort((a, b) => a.x - b.x);
      const text = rowSorted.map((t) => t.text).join('  ').replace(/\s{3,}/g, '  ').trim();
      if (text) {
        visualRows.push({
          page,
          y: g.sumY / g.tokens.length,
          tokens: rowSorted,
          text,
        });
      }
    }
  }
  return visualRows;
}

export function runSampleMarksheetCase(
  sampleId: string,
  subjectMaster: SubjectMasterRecord[]
): ExtractedDocumentResult {
  const sample = SAMPLE_MARKSHEET_CASES.find((c) => c.id === sampleId) || SAMPLE_MARKSHEET_CASES[0];
  return parseVisualLines({
    sourceLabel: `Sample Tester — ${sample.label}`,
    lines: sample.lines.map((text) => ({
      text,
      page: 1,
      confidence: sample.method === 'TESSERACT' ? 78 : undefined,
    })),
    subjectMaster,
    method: sample.method,
    textLayerUsable: sample.textLayerUsable,
    pageCount: 1,
  });
}
