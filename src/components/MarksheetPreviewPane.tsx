import { useEffect, useRef, useState } from 'react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  RefreshCw,
  RotateCw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export interface PreviewQueueItem {
  id: string;
  fileName: string;
  thumbnailUrl: string | null;
  status: 'queued' | 'processing' | 'done' | 'error';
  rotationDeg: number;
}

interface Props {
  file: File | null;
  enhancedPreviewUrl?: string | null;
  onRotateAndRescan?: (rotationDeg: number) => void;
  rescanning?: boolean;
  items?: PreviewQueueItem[];
  activeItemId?: string | null;
  onSelectItem?: (id: string) => void;
  onRemoveItem?: (id: string) => void;
  rotationDeg?: number;
  onRotationChange?: (deg: number) => void;
}

export function MarksheetPreviewPane({
  file,
  enhancedPreviewUrl = null,
  onRotateAndRescan,
  rescanning = false,
  items = [],
  activeItemId = null,
  onSelectItem,
  onRemoveItem,
  rotationDeg,
  onRotationChange,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'original' | 'enhanced'>('original');
  const [pageCount, setPageCount] = useState<number>(1);
  const [pageNo, setPageNo] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1);
  const [localRotation, setLocalRotation] = useState<number>(0);
  const [rendering, setRendering] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const rotation = typeof rotationDeg === 'number' ? rotationDeg : localRotation;
  const setRotation = (next: number) => {
    if (onRotationChange) {
      onRotationChange(next);
    } else {
      setLocalRotation(next);
    }
  };

  const isPdf = Boolean(
    file && (file.type.toLowerCase() === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))
  );

  // Reset view controls when file changes
  useEffect(() => {
    setPageNo(1);
    setZoom(1);
    if (typeof rotationDeg !== 'number') {
      setLocalRotation(0);
    }
    setError(null);
    setViewMode('original');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // If enhanced preview clears, return to original
  useEffect(() => {
    if (!enhancedPreviewUrl && viewMode === 'enhanced') {
      setViewMode('original');
    }
  }, [enhancedPreviewUrl, viewMode]);

  // Manage local object URL for JPG/PNG images (strictly revoked on change/unmount)
  useEffect(() => {
    if (!file || isPdf) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file, isPdf]);

  // Render PDF page locally via self-hosted PDF.js worker
  useEffect(() => {
    if (!file || !isPdf || viewMode === 'enhanced') {
      if (!file || !isPdf) setPageCount(1);
      return;
    }

    let cancelled = false;
    let pdfDoc: { numPages: number; getPage: (n: number) => Promise<any>; destroy?: () => Promise<void> } | null = null;
    let loadingTask: { destroy?: () => Promise<void> } | null = null;

    const renderPage = async () => {
      setRendering(true);
      setError(null);
      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        const buffer = await file.arrayBuffer();
        if (cancelled) return;
        const task = pdfjsLib.getDocument({ data: buffer });
        loadingTask = task as unknown as { destroy?: () => Promise<void> };
        const doc = await task.promise;
        pdfDoc = doc as unknown as { numPages: number; getPage: (n: number) => Promise<any>; destroy?: () => Promise<void> };
        if (cancelled) {
          await pdfDoc.destroy?.();
          return;
        }

        setPageCount(doc.numPages);
        const safePage = Math.max(1, Math.min(pageNo, doc.numPages));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const scale = Math.max(0.75, Math.min(3, 1.35 * zoom));
        const viewport = page.getViewport({ scale, rotation });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to preview PDF locally.');
        }
      } finally {
        if (!cancelled) setRendering(false);
        await pdfDoc?.destroy?.().catch(() => undefined);
        await loadingTask?.destroy?.().catch(() => undefined);
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      void pdfDoc?.destroy?.().catch(() => undefined);
      void loadingTask?.destroy?.().catch(() => undefined);
    };
  }, [file, isPdf, pageNo, zoom, rotation, viewMode]);

  // Clear canvas memory on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  if (!file) {
    return (
      <div className="luxury-card rounded-2xl border-dashed p-7 text-center space-y-2.5">
        <div className="mx-auto h-10 w-10 rounded-xl border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] flex items-center justify-center">
          <FileText className="h-5 w-5 text-[var(--color-accent)]" />
        </div>
        <p className="text-sm font-medium text-[var(--color-ink)]">No marksheet loaded</p>
        <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed max-w-[34ch] mx-auto">
          Select a PDF, or one or more JPG/PNG screenshots to inspect side-by-side. Files stay strictly in your browser.
        </p>
      </div>
    );
  }

  const activeIndex = items.findIndex((it) => it.id === activeItemId);

  return (
    <div className="luxury-card rounded-2xl overflow-hidden flex flex-col max-h-[78vh]">
      {/* Multi-Screenshot Thumbnail Switcher */}
      {items.length > 1 && (
        <div
          className="px-3 py-2.5 border-b border-[var(--color-line)] bg-[var(--color-canvas)]/90 flex items-center gap-2 overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Uploaded screenshots"
        >
          {items.map((item, idx) => {
            const isActive = item.id === activeItemId;
            return (
              <div key={item.id} className="relative shrink-0 group">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`View screenshot ${idx + 1}: ${item.fileName}`}
                  onClick={() => onSelectItem?.(item.id)}
                  className={`relative h-[52px] w-[52px] min-h-[44px] min-w-[44px] rounded-lg overflow-hidden border transition-all duration-150 cursor-pointer flex items-center justify-center bg-[#06120E] ${
                    isActive
                      ? 'border-[var(--color-accent)] ring-1 ring-[var(--color-accent)]/40 opacity-100'
                      : 'border-[var(--color-line-strong)] opacity-70 hover:opacity-100'
                  }`}
                >
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      alt={item.fileName}
                      className="h-full w-full object-cover"
                      style={{ transform: item.rotationDeg ? `rotate(${item.rotationDeg}deg)` : undefined }}
                    />
                  ) : (
                    <FileText className="h-4 w-4 text-[var(--color-ink-muted)]" />
                  )}
                  <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[9px] font-mono tabular-nums text-white leading-tight">
                    {idx + 1}
                  </span>
                  {item.status === 'processing' && (
                    <span className="absolute inset-0 bg-black/55 flex items-center justify-center">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" />
                    </span>
                  )}
                  {item.status === 'error' && (
                    <span className="absolute inset-0 bg-black/60 flex items-center justify-center">
                      <AlertTriangle className="h-3.5 w-3.5 text-[var(--color-bad)]" />
                    </span>
                  )}
                </button>
                {onRemoveItem && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveItem(item.id);
                    }}
                    aria-label={`Remove screenshot ${idx + 1}: ${item.fileName}`}
                    title="Remove screenshot"
                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-[var(--color-surface-elevated)] border border-[var(--color-line-strong)] text-[var(--color-ink-secondary)] hover:text-[var(--color-bad)] hover:border-[var(--color-bad-border)] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Toolbar */}
      <div className="px-3.5 py-2.5 border-b border-[var(--color-line)] bg-[var(--color-surface-elevated)] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-[var(--color-ink)] truncate">
            {items.length > 1 && activeIndex >= 0 ? `${activeIndex + 1}/${items.length} · ` : ''}
            {file.name}
          </p>
          <p className="text-[10px] font-mono text-[var(--color-ink-muted)]">
            {viewMode === 'enhanced' ? 'Deskewed · Sauvola adaptive' : 'Original · Local only'}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0 flex-wrap">
          {enhancedPreviewUrl && (
            <div className="inline-flex rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-0.5 mr-1">
              <button
                type="button"
                onClick={() => setViewMode('original')}
                className={`px-2 py-1 text-[10px] font-mono rounded-md cursor-pointer transition-colors ${
                  viewMode === 'original'
                    ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                    : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                Orig
              </button>
              <button
                type="button"
                onClick={() => setViewMode('enhanced')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-md cursor-pointer transition-colors ${
                  viewMode === 'enhanced'
                    ? 'bg-[var(--color-accent)] text-[#050e0b] font-semibold'
                    : 'text-[var(--color-ink-muted)] hover:text-[var(--color-accent)]'
                }`}
              >
                <Sparkles className="h-2.5 w-2.5" />
                OCR
              </button>
            </div>
          )}

          {isPdf && viewMode === 'original' && pageCount > 1 && (
            <>
              <button
                type="button"
                onClick={() => setPageNo((p) => Math.max(1, p - 1))}
                disabled={pageNo <= 1}
                className="btn-motion p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-secondary)] disabled:opacity-35 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1 text-[11px] font-mono tabular-nums text-[var(--color-ink)]">
                {pageNo}/{pageCount}
              </span>
              <button
                type="button"
                onClick={() => setPageNo((p) => Math.min(pageCount, p + 1))}
                disabled={pageNo >= pageCount}
                className="btn-motion p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-secondary)] disabled:opacity-35 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            className="btn-motion p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="px-1 text-[11px] font-mono tabular-nums text-[var(--color-ink-secondary)] min-w-[36px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
            className="btn-motion p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((rotation + 90) % 360)}
            className="btn-motion p-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] cursor-pointer"
            aria-label="Rotate 90 degrees"
            title="Rotate 90°"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          {onRotateAndRescan && (
            <button
              type="button"
              disabled={rescanning}
              onClick={() => onRotateAndRescan(rotation)}
              className="btn-motion inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)] text-[10px] font-mono font-semibold hover:bg-[var(--color-accent)] hover:text-[#050e0b] disabled:opacity-50 cursor-pointer"
              title="Re-run OCR at current rotation"
            >
              <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
              <span>Re-scan</span>
            </button>
          )}
        </div>
      </div>

      {/* Preview Canvas */}
      <div className="flex-1 overflow-auto bg-[#06120E] p-3 sm:p-4 flex items-start justify-center min-h-[260px]">
        {error && (
          <div className="rounded-lg border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] px-4 py-3 text-xs text-[var(--color-bad)]">
            {error}
          </div>
        )}

        {!error && viewMode === 'enhanced' && enhancedPreviewUrl && (
          <img
            src={enhancedPreviewUrl}
            alt="Deskewed Sauvola enhanced marksheet preview"
            style={{
              width: `${Math.round(zoom * 100)}%`,
              maxWidth: 'none',
            }}
            className="rounded-md bg-white shadow-2xl"
          />
        )}

        {!error && viewMode === 'original' && isPdf && (
          <div className="relative">
            {rendering && (
              <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px] flex items-center justify-center rounded-md">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--color-accent)]" />
              </div>
            )}
            <canvas ref={canvasRef} className="max-w-full h-auto shadow-2xl bg-white rounded-md" />
          </div>
        )}

        {!error && viewMode === 'original' && !isPdf && imageUrl && (
          <img
            src={imageUrl}
            alt="Local marksheet preview"
            style={{
              width: `${Math.round(zoom * 100)}%`,
              maxWidth: 'none',
              transform: `rotate(${rotation}deg)`,
              transformOrigin: 'center center',
            }}
            className="rounded-md shadow-2xl bg-white transition-transform duration-200"
          />
        )}
      </div>
    </div>
  );
}
