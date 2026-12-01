'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { renderStrokes, type Point, type Stroke, type Tool } from './draw';

export interface AnnotatorProps {
  /** The picture the user chose. */
  file: Blob;
  onCancel: () => void;
  /** Called with the finished picture (JPEG, drawings included). */
  onDone: (picture: Blob) => void | Promise<void>;
  sendLabel?: string;
  busy?: boolean;
}

const MAX_SIDE = 1600;
const COLORS = [
  { name: 'Red', value: '#ef4444' },
  { name: 'Yellow', value: '#facc15' },
  { name: 'Green', value: '#22c55e' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'White', value: '#ffffff' },
];
const TOOLS: { id: Tool; label: string; icon: string; hint: string }[] = [
  { id: 'arrow', label: 'Arrow', icon: '➜', hint: 'Drag from where the arrow starts to what it points at' },
  { id: 'highlight', label: 'Highlight', icon: '▮', hint: 'Paint over the part you want to highlight' },
  { id: 'pen', label: 'Draw', icon: '✎', hint: 'Draw or circle anything by hand' },
];

async function loadPicture(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // Safe: the decoded image stays usable after the URL is revoked.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Full-screen picture editor: draw arrows, highlight areas or draw freehand, then send.
 * Works with mouse, touch and pen. The drawings are flattened into the picture.
 */
export function ImageAnnotator({ file, onCancel, onDone, sendLabel = 'Send', busy = false }: AnnotatorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState(COLORS[0]!.value);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const drawing = useRef<Stroke | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPicture(file)
      .then((img) => {
        if (cancelled) return;
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        imgRef.current = img;
        setSize({ w: Math.round(img.naturalWidth * scale), h: Math.round(img.naturalHeight * scale) });
      })
      .catch(() => !cancelled && setError('This picture could not be opened. Try a JPG or PNG.'));
    return () => {
      cancelled = true;
    };
  }, [file]);

  const paint = useCallback(
    (extra?: Stroke | null) => {
      const c = canvasRef.current;
      const img = imgRef.current;
      if (!c || !img || !size) return;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.drawImage(img, 0, 0, size.w, size.h);
      renderStrokes(ctx, extra ? [...strokes, extra] : strokes, size.w, size.h);
    },
    [strokes, size],
  );

  useEffect(() => paint(), [paint]);

  const toPicture = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * size!.w, y: ((e.clientY - r.top) / r.height) * size!.h };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!size || busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPicture(e);
    drawing.current = { tool, color: tool === 'highlight' && color === '#ef4444' ? '#facc15' : color, points: [p] };
    paint(drawing.current);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = drawing.current;
    if (!s) return;
    const p = toPicture(e);
    if (s.tool === 'arrow') s.points = [s.points[0]!, p];
    else s.points.push(p);
    paint(s);
  };
  const onUp = () => {
    const s = drawing.current;
    drawing.current = null;
    if (!s) return;
    // A tap with the arrow tool (no drag) adds nothing.
    if (s.tool === 'arrow' && (s.points.length < 2 || Math.hypot(s.points[1]!.x - s.points[0]!.x, s.points[1]!.y - s.points[0]!.y) < 8)) return paint();
    setStrokes((prev) => [...prev, s]);
  };

  const send = () => {
    const c = canvasRef.current;
    if (!c) return;
    paint();
    c.toBlob((b) => b && void onDone(b), 'image/jpeg', 0.88);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') setStrokes((s) => s.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const btn = 'rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-40';
  return (
    <div role="dialog" aria-modal="true" aria-label="Edit picture" className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white">
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <button type="button" onClick={onCancel} className={`${btn} hover:bg-white/10`}>Cancel</button>
        <p className="min-w-0 flex-1 truncate text-center text-sm text-white/70">{TOOLS.find((t) => t.id === tool)?.hint}</p>
        <button type="button" onClick={send} disabled={!size || busy} className={`${btn} bg-green-600 px-4 hover:bg-green-700`}>
          {busy ? 'Sending…' : sendLabel}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {error ? (
          <p role="alert" className="text-center text-sm text-red-300">{error}</p>
        ) : !size ? (
          <p className="text-sm text-white/60">Opening picture…</p>
        ) : (
          <canvas
            ref={canvasRef}
            width={size.w}
            height={size.h}
            aria-label="Picture. Draw on it with the selected tool."
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="max-h-full max-w-full cursor-crosshair rounded-md object-contain"
            style={{ touchAction: 'none', aspectRatio: `${size.w} / ${size.h}` }}
          />
        )}
      </div>
      <div className="space-y-2 border-t border-white/10 px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-center gap-1.5" role="group" aria-label="Tool">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" aria-pressed={tool === t.id} onClick={() => setTool(t.id)} className={`${btn} flex items-center gap-1.5 ${tool === t.id ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}>
              <span aria-hidden>{t.icon}</span> {t.label}
            </button>
          ))}
          <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={strokes.length === 0} className={`${btn} bg-white/10 hover:bg-white/20`}>Undo</button>
        </div>
        <div className="flex items-center justify-center gap-2.5" role="group" aria-label="Colour">
          {COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-label={c.name}
              aria-pressed={color === c.value}
              onClick={() => setColor(c.value)}
              className={`size-8 rounded-full ring-offset-2 ring-offset-black ${color === c.value ? 'ring-2 ring-white' : ''}`}
              style={{ backgroundColor: c.value }}
            />
          ))}
          <button type="button" onClick={() => setStrokes([])} disabled={strokes.length === 0} className={`${btn} ml-2 bg-white/10 hover:bg-white/20`}>Clear</button>
        </div>
      </div>
    </div>
  );
}
