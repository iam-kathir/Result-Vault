import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ExtractedDocumentResult, SubjectMasterRecord } from '../types/domain';
import {
  ExtractionProgress,
  groupTokensIntoVisualRows,
  parseVisualLines,
  PositionedToken,
} from './marksheetTextParser';
import { buildPreprocessedCanvases } from './ocrPreprocessor';

export {
  createEmptySubjectRows,
  matchCourseCodeScoped,
  parseVisualLines,
  groupTokensIntoVisualRows,
  runSampleMarksheetCase,
  SAMPLE_MARKSHEET_CASES,
} from './marksheetTextParser';
export type {
  ExtractionProgress,
  PositionedToken,
  SampleMarksheetCase,
  VisualRow,
} from './marksheetTextParser';

export interface FileExtractionHandle {
  result: ExtractedDocumentResult;
  /** Local object URL of the deskewed/enhanced preview image (revoked on cleanup). */
  enhancedPreviewUrl: string | null;
  cleanup: () => Promise<void>;
}

const MAX_OCR_CANVAS_SIDE = 2600;

/**
 * Configures Tesseract worker for tabular marksheet recognition:
 * - PSM 6 treats the marksheet as a uniform block of rows/tables
 * - preserve_interword_spaces retains horizontal column gaps
 */
async function configureTesseractWorker(
  worker: { setParameters?: (params: Record<string, string>) => Promise<unknown> },
  psm: '6' | '3' = '6'
): Promise<void> {
  if (typeof worker.setParameters === 'function') {
    try {
      await worker.setParameters({
        tessedit_pageseg_mode: psm,
        preserve_interword_spaces: '1',
      });
    } catch {
      // Non-fatal if engine rejects optional parameter
    }
  }
}

/**
 * Merges Pass 1 (contrast-stretched grayscale) and Pass 2 (Sauvola adaptive binary)
 * row-by-row without guessing or hallucinating. Flags disagreements for manual check.
 */
function mergeMultiPassResults(
  pass1: ExtractedDocumentResult,
  pass2: ExtractedDocumentResult,
  skewAngleDeg: number,
  pass1Conf: number,
  pass2Conf: number
): ExtractedDocumentResult {
  const pass2ByCode = new Map(pass2.subjects.map((s) => [s.courseCode, s]));
  let matchedFromPass2 = 0;

  const mergedSubjects = pass1.subjects.map((s1) => {
    const s2 = pass2ByCode.get(s1.courseCode);
    if (!s2) return s1;

    // Pass 1 missed the row completely, Pass 2 caught it
    if (!s1.detectedInDoc && s2.detectedInDoc) {
      matchedFromPass2++;
      return {
        ...s2,
        lowConfidenceReason:
          s2.lowConfidenceReason || 'Recovered by enhanced adaptive OCR pass — double-check against marksheet.',
      };
    }

    // Both caught it: fill empty grade/GP from Pass 2 or flag any disagreement
    if (s1.detectedInDoc && s2.detectedInDoc) {
      const next = { ...s1 };
      if (!next.verifiedGrade && s2.verifiedGrade) {
        next.verifiedGrade = s2.verifiedGrade;
        next.ocrGrade = s2.ocrGrade;
        matchedFromPass2++;
      }
      if (!next.verifiedGradePoint && s2.verifiedGradePoint) {
        next.verifiedGradePoint = s2.verifiedGradePoint;
        next.ocrGradePoint = s2.ocrGradePoint;
      }
      const gradeConflict =
        Boolean(s1.verifiedGrade && s2.verifiedGrade && s1.verifiedGrade !== s2.verifiedGrade);
      const gpConflict =
        Boolean(s1.verifiedGradePoint && s2.verifiedGradePoint && s1.verifiedGradePoint !== s2.verifiedGradePoint);

      if (gradeConflict || gpConflict) {
        const note = `OCR passes differed (${s1.verifiedGrade || '—'}/${s1.verifiedGradePoint || '—'} vs ${s2.verifiedGrade || '—'}/${s2.verifiedGradePoint || '—'}) — confirm visually.`;
        next.lowConfidenceReason = next.lowConfidenceReason
          ? `${next.lowConfidenceReason} ${note}`
          : note;
      }
      return next;
    }

    return s1;
  });

  const mergedGpa = pass1.extractedGpa || pass2.extractedGpa;
  const mergedGpaRaw = pass1.extractedGpaRaw || pass2.extractedGpaRaw;
  const mergedReg = pass1.extractedRegisterNumber || pass2.extractedRegisterNumber;
  const mergedName = pass1.extractedName || pass2.extractedName;

  const warnings = [...pass1.warnings];
  if (pass1.extractedGpa && pass2.extractedGpa && pass1.extractedGpa !== pass2.extractedGpa) {
    warnings.unshift(`OCR passes read slightly different GPA values (${pass1.extractedGpa} vs ${pass2.extractedGpa}). Confirm exact GPA from your marksheet.`);
  }

  return {
    ...pass1,
    subjects: mergedSubjects,
    extractedGpa: mergedGpa,
    extractedGpaRaw: mergedGpaRaw,
    extractedRegisterNumber: mergedReg,
    extractedName: mergedName,
    warnings,
    ocrStats: {
      skewAngleDeg,
      passesRun: 2,
      pass1Confidence: Math.round(pass1Conf),
      pass2Confidence: Math.round(pass2Conf),
      matchedFromPass2,
    },
  };
}

async function canvasToBlobUrl(canvas: HTMLCanvasElement): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(null);
          resolve(URL.createObjectURL(blob));
        },
        'image/png',
        0.92
      );
    } catch {
      resolve(null);
    }
  });
}

/**
 * Local in-browser extraction:
 * 1. PDF -> PDF.js coordinate-aware text layer first (fast, exact, no Tesseract loaded).
 * 2. Scanned PDF -> render pages -> deskew + Sauvola -> multi-pass Tesseract.js.
 * 3. JPG/JPEG/PNG -> deskew + contrast stretch + integral Sauvola -> multi-pass Tesseract.js.
 * Original file bytes never leave the browser.
 */
export async function extractMarksheetLocally(
  file: File,
  subjectMaster: SubjectMasterRecord[],
  onProgress: (p: ExtractionProgress) => void,
  options?: { manualRotationDeg?: number }
): Promise<FileExtractionHandle> {
  const manualRotationDeg = options?.manualRotationDeg || 0;
  const objectUrls: string[] = [];
  const tempCanvases: HTMLCanvasElement[] = [];
  let tesseractWorker: {
    recognize: (src: HTMLCanvasElement | string) => Promise<{ data: { text: string; confidence: number } }>;
    setParameters?: (params: Record<string, string>) => Promise<unknown>;
    terminate: () => Promise<unknown>;
  } | null = null;
  let pdfDoc: { destroy?: () => Promise<void> } | null = null;
  let loadingTask: { destroy?: () => Promise<void> } | null = null;
  let enhancedPreviewUrl: string | null = null;

  const clearCanvas = (c: HTMLCanvasElement) => {
    try {
      c.width = 0;
      c.height = 0;
    } catch {
      // ignore
    }
  };

  const cleanup = async () => {
    for (const c of tempCanvases) {
      clearCanvas(c);
    }
    tempCanvases.length = 0;

    for (const u of objectUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
    objectUrls.length = 0;
    enhancedPreviewUrl = null;

    if (pdfDoc?.destroy) {
      try {
        await pdfDoc.destroy();
      } catch {
        // ignore
      }
      pdfDoc = null;
    }
    if (loadingTask?.destroy) {
      try {
        await loadingTask.destroy();
      } catch {
        // ignore
      }
      loadingTask = null;
    }
    if (tesseractWorker) {
      try {
        await tesseractWorker.terminate();
      } catch {
        // ignore
      }
      tesseractWorker = null;
    }
  };

  const terminateWorker = async () => {
    const active = tesseractWorker;
    tesseractWorker = null;
    if (active) {
      await active.terminate().catch(() => undefined);
    }
  };

  const runTwoPassOnCanvases = async (
    grayCanvases: HTMLCanvasElement[],
    sauvolaCanvases: HTMLCanvasElement[],
    skewDeg: number,
    baseWarnings: string[],
    pageCount: number
  ): Promise<ExtractedDocumentResult> => {
    const Tesseract = await import('tesseract.js');
    // Note: Tesseract.createWorker('eng') loads WASM and language traineddata from the default CDN,
    // which requires network access to that CDN unless assets are self-hosted in public/.
    const worker = (await Tesseract.createWorker('eng')) as unknown as NonNullable<typeof tesseractWorker>;
    tesseractWorker = worker;
    await configureTesseractWorker(worker, '6');

    // Pass 1: contrast-stretched grayscale with PSM 6
    const p1Lines: Array<{ text: string; page: number; confidence?: number }> = [];
    let p1ConfSum = 0;
    for (let i = 0; i < grayCanvases.length; i++) {
      onProgress({
        stage: 'ocr_run',
        label: `Pass 1/2: Reading page ${i + 1} of ${grayCanvases.length} (PSM 6)…`,
        percent: 52 + Math.round(((i + 1) / grayCanvases.length) * 18),
      });
      const recognized = await worker.recognize(grayCanvases[i]);
      p1ConfSum += recognized.data.confidence || 0;
      (recognized.data.text || '').split(/\r?\n/).forEach((line) => {
        if (line.trim()) p1Lines.push({ text: line, page: i + 1, confidence: recognized.data.confidence });
      });
    }
    const p1Conf = grayCanvases.length > 0 ? p1ConfSum / grayCanvases.length : 0;

    const pass1Result = parseVisualLines({
      sourceLabel: file.name,
      lines: p1Lines,
      subjectMaster,
      method: 'TESSERACT',
      textLayerUsable: false,
      pageCount,
    });

    const detectedCount = pass1Result.subjects.filter((s) => s.detectedInDoc).length;
    const expectedCount = Math.max(1, pass1Result.subjects.length);
    const shouldRunPass2 = p1Conf < 85 || detectedCount < Math.ceil(expectedCount * 0.72) || !pass1Result.extractedGpa;

    if (!shouldRunPass2 || sauvolaCanvases.length === 0) {
      return {
        ...pass1Result,
        warnings: [...baseWarnings, ...pass1Result.warnings],
        ocrStats: {
          skewAngleDeg: skewDeg,
          passesRun: 1,
          pass1Confidence: Math.round(p1Conf),
          matchedFromPass2: 0,
        },
      };
    }

    // Pass 2: Sauvola adaptive binarized canvas (removes camera shadows & tinted headers)
    const p2Lines: Array<{ text: string; page: number; confidence?: number }> = [];
    let p2ConfSum = 0;
    for (let i = 0; i < sauvolaCanvases.length; i++) {
      onProgress({
        stage: 'ocr_run',
        label: `Pass 2/2: Shadow-cleaned scan on page ${i + 1} of ${sauvolaCanvases.length}…`,
        percent: 72 + Math.round(((i + 1) / sauvolaCanvases.length) * 18),
      });
      const recognized = await worker.recognize(sauvolaCanvases[i]);
      p2ConfSum += recognized.data.confidence || 0;
      (recognized.data.text || '').split(/\r?\n/).forEach((line) => {
        if (line.trim()) p2Lines.push({ text: line, page: i + 1, confidence: recognized.data.confidence });
      });
    }
    const p2Conf = sauvolaCanvases.length > 0 ? p2ConfSum / sauvolaCanvases.length : 0;

    const pass2Result = parseVisualLines({
      sourceLabel: file.name,
      lines: p2Lines,
      subjectMaster,
      method: 'TESSERACT',
      textLayerUsable: false,
      pageCount,
    });

    const merged = mergeMultiPassResults(pass1Result, pass2Result, skewDeg, p1Conf, p2Conf);
    merged.warnings = [...baseWarnings, ...merged.warnings];
    return merged;
  };

  try {
    const mime = file.type.toLowerCase();
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const isPdf = mime === 'application/pdf' || ext === 'pdf';

    if (isPdf) {
      onProgress({ stage: 'pdf_text', label: 'Reading PDF text layer locally…', percent: 25 });
      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

      const buffer = await file.arrayBuffer();
      const task = pdfjsLib.getDocument({ data: buffer });
      loadingTask = task as unknown as { destroy?: () => Promise<void> };
      const doc = await task.promise;
      pdfDoc = doc as unknown as { destroy?: () => Promise<void> };

      const allTokens: PositionedToken[] = [];
      let totalChars = 0;
      const pagesToRead = Math.min(doc.numPages, 4);

      for (let p = 1; p <= pagesToRead; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        for (const item of tc.items) {
          if ('str' in item && typeof item.str === 'string' && item.str.trim()) {
            const transform = item.transform as number[];
            allTokens.push({
              text: item.str.trim(),
              x: transform[4] || 0,
              y: transform[5] || 0,
              width: item.width || 0,
              height: Math.abs(transform[3] || item.height || 10),
              page: p,
            });
            totalChars += item.str.trim().length;
          }
        }
      }

      if (totalChars >= 120 && manualRotationDeg === 0) {
        const visualRows = groupTokensIntoVisualRows(allTokens);
        onProgress({ stage: 'parsing', label: 'Matching courses and checking column alignment…', percent: 88 });
        const result = parseVisualLines({
          sourceLabel: file.name,
          lines: visualRows.map((r) => ({ text: r.text, page: r.page })),
          visualRows,
          subjectMaster,
          method: 'PDF_TEXT',
          textLayerUsable: true,
          pageCount: doc.numPages,
        });
        if (doc.numPages > pagesToRead) {
          result.warnings.push(
            `This PDF has ${doc.numPages} pages; text extraction checked only the first ${pagesToRead} pages. Please verify any courses or GPA on later pages manually.`
          );
        }
        await cleanup();
        onProgress({ stage: 'done', label: 'PDF text extraction complete.', percent: 100 });
        return { result, enhancedPreviewUrl: null, cleanup };
      }

      // Scanned PDF fallback — render, deskew, Sauvola, and run multi-pass OCR
      onProgress({ stage: 'pdf_render', label: 'Deskewing and enhancing scanned PDF pages…', percent: 35 });
      const pagesToOcr = Math.min(doc.numPages, 2);
      const grayList: HTMLCanvasElement[] = [];
      const sauvolaList: HTMLCanvasElement[] = [];
      let firstSkew = 0;

      for (let p = 1; p <= pagesToOcr; p++) {
        const page = await doc.getPage(p);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const targetScale = Math.min(
          2.5,
          MAX_OCR_CANVAS_SIDE / Math.max(1, baseViewport.width, baseViewport.height)
        );
        const viewport = page.getViewport({ scale: Math.max(1.5, targetScale), rotation: manualRotationDeg });
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = Math.round(viewport.width);
        rawCanvas.height = Math.round(viewport.height);
        const ctx = rawCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
          await page.render({ canvasContext: ctx, viewport, canvas: rawCanvas }).promise;
          const prep = buildPreprocessedCanvases(rawCanvas, 0, MAX_OCR_CANVAS_SIDE);
          clearCanvas(rawCanvas);
          if (p === 1) firstSkew = prep.skewAngleDeg;
          grayList.push(prep.grayCanvas);
          sauvolaList.push(prep.sauvolaCanvas);
          tempCanvases.push(prep.grayCanvas, prep.sauvolaCanvas);
        }
      }

      if (sauvolaList[0]) {
        enhancedPreviewUrl = await canvasToBlobUrl(sauvolaList[0]);
        if (enhancedPreviewUrl) objectUrls.push(enhancedPreviewUrl);
      }

      const ocrWarnings = [
        'Scanned PDF processed locally with deskew and adaptive OCR. Review every field before submitting.',
      ];
      if (doc.numPages > pagesToOcr) {
        ocrWarnings.push(
          `This scanned PDF has ${doc.numPages} pages; OCR processed only the first ${pagesToOcr} pages. Please verify any courses or GPA on later pages manually.`
        );
      }

      const result = await runTwoPassOnCanvases(
        grayList,
        sauvolaList,
        firstSkew,
        ocrWarnings,
        doc.numPages
      );

      // Release pixel memory immediately while keeping enhancedPreviewUrl alive until cleanup()
      for (const c of tempCanvases) clearCanvas(c);
      tempCanvases.length = 0;
      await terminateWorker();
      if (pdfDoc?.destroy) {
        await pdfDoc.destroy().catch(() => undefined);
        pdfDoc = null;
      }
      if (loadingTask?.destroy) {
        await loadingTask.destroy().catch(() => undefined);
        loadingTask = null;
      }

      onProgress({ stage: 'done', label: 'Enhanced local OCR complete.', percent: 100 });
      return { result, enhancedPreviewUrl, cleanup };
    }

    // Image path (JPG / JPEG / PNG) — deskew + contrast stretch + Sauvola + multi-pass OCR
    onProgress({ stage: 'ocr_load', label: 'Deskewing & enhancing marksheet locally…', percent: 28 });
    const url = URL.createObjectURL(file);
    objectUrls.push(url);

    const imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file in browser.'));
      el.src = url;
    });

    const prep = buildPreprocessedCanvases(imgEl, manualRotationDeg, MAX_OCR_CANVAS_SIDE);
    tempCanvases.push(prep.grayCanvas, prep.sauvolaCanvas);

    enhancedPreviewUrl = await canvasToBlobUrl(prep.sauvolaCanvas);
    if (enhancedPreviewUrl) objectUrls.push(enhancedPreviewUrl);

    const result = await runTwoPassOnCanvases(
      [prep.grayCanvas],
      [prep.sauvolaCanvas],
      prep.skewAngleDeg,
      ['Image OCR is assistive only. Double-check every grade, GP, and decimal against your sheet.'],
      1
    );

    // Clear raw canvases immediately while keeping enhancedPreviewUrl until cleanup()
    for (const c of tempCanvases) clearCanvas(c);
    tempCanvases.length = 0;
    await terminateWorker();

    onProgress({ stage: 'done', label: 'Enhanced local OCR complete.', percent: 100 });
    return { result, enhancedPreviewUrl, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
