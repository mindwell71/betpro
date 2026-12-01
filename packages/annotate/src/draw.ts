/** Drawing maths for the picture editor (kept free of React so it can be tested and reused). */
export type Tool = 'arrow' | 'highlight' | 'pen';
export interface Point { x: number; y: number }
/** Points are in picture pixels, so drawings stay in place at any screen size. */
export interface Stroke { tool: Tool; color: string; points: Point[] }

export const widths = (w: number, h: number) => {
  const base = Math.max(w, h);
  return { pen: Math.max(4, base / 200), arrow: Math.max(6, base / 110), highlight: Math.max(16, base / 30) };
};

export function drawArrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, width: number, color: string) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = width * 4.5;
  // Stop the shaft inside the head so its square end doesn't poke through the tip.
  const shaftEnd = { x: to.x - Math.cos(angle) * head * 0.6, y: to.y - Math.sin(angle) * head * 0.6 };
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  // A thin dark outline keeps arrows visible on light and dark pictures alike.
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = width;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(shaftEnd.x, shaftEnd.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 7), to.y - head * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 7), to.y - head * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPath(ctx: CanvasRenderingContext2D, pts: Point[]) {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  if (pts.length === 1) ctx.lineTo(pts[0]!.x + 0.01, pts[0]!.y);
  // Smooth the line through the midpoints of the touch samples.
  for (let i = 1; i < pts.length - 1; i++) {
    const mid = { x: (pts[i]!.x + pts[i + 1]!.x) / 2, y: (pts[i]!.y + pts[i + 1]!.y) / 2 };
    ctx.quadraticCurveTo(pts[i]!.x, pts[i]!.y, mid.x, mid.y);
  }
  if (pts.length > 1) ctx.lineTo(pts.at(-1)!.x, pts.at(-1)!.y);
  ctx.stroke();
}

export function renderStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], w: number, h: number) {
  const lw = widths(w, h);
  for (const s of strokes) {
    if (s.points.length === 0) continue;
    if (s.tool === 'arrow') {
      if (s.points.length >= 2) drawArrow(ctx, s.points[0]!, s.points.at(-1)!, lw.arrow, s.color);
      continue;
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = s.color;
    if (s.tool === 'highlight') {
      // Highlighter: wide and see-through, like a marker pen over the picture.
      ctx.globalAlpha = 0.38;
      ctx.lineWidth = lw.highlight;
    } else {
      ctx.lineWidth = lw.pen;
    }
    drawPath(ctx, s.points);
    ctx.restore();
  }
}
