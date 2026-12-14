// Gedeeld whiteboard: host, co-hosts en sprekers tekenen, iedereen kijkt mee.
import { useEffect, useRef, useState } from 'react';

const COLORS = ['#111111', '#dc2626', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed'];
const SIZES = [3, 8, 20];
const ERASER = '#ffffff';

export default function Whiteboard({ strokes, canDraw, isMod, onDraw, onClear }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const current = useRef(null);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[0]);
  const [box, setBox] = useState({ w: 800, h: 450 });

  // Vast 16:9-vlak dat in de beschikbare ruimte past
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth;
      const H = el.clientHeight - 52;
      const w = Math.max(200, Math.min(W, (H * 16) / 9));
      setBox({ w: Math.round(w), h: Math.round((w * 9) / 16) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Alles opnieuw tekenen als er iets verandert
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = box.w * dpr;
    c.height = box.h * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, box.w, box.h);
    for (const s of strokes) paint(ctx, s, box);
    if (current.current) paint(ctx, current.current, box);
  }, [strokes, box]);

  const pos = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  function down(e) {
    if (!canDraw) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Lijndikte relatief aan een vlak van 1000 px breed, zodat het overal even dik lijkt
    current.current = { color, width: size, points: [pos(e)] };
  }
  function move(e) {
    const s = current.current;
    if (!s) return;
    const p = pos(e);
    const last = s.points[s.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.002 || s.points.length >= 400) return;
    s.points.push(p);
    const ctx = canvas.current.getContext('2d');
    paint(ctx, { ...s, points: [last, p] }, box);
  }
  function up() {
    const s = current.current;
    current.current = null;
    if (s) onDraw(s);
  }

  return (
    <div className="wb" ref={wrap}>
      <div className="wb-tools">
        {canDraw ? (
          <>
            {COLORS.map((c) => (
              <button key={c} className={'swatch' + (color === c ? ' on' : '')} style={{ background: c }} onClick={() => setColor(c)} title="Kleur" />
            ))}
            <button className={'swatch eraser' + (color === ERASER ? ' on' : '')} onClick={() => setColor(ERASER)} title="Gum">🧽</button>
            <span className="sep" />
            {SIZES.map((s) => (
              <button key={s} className={'size' + (size === s ? ' on' : '')} onClick={() => setSize(s)} title="Dikte">
                <span style={{ width: s / 2 + 3, height: s / 2 + 3 }} />
              </button>
            ))}
            {isMod && (
              <button className="link" onClick={() => window.confirm('Whiteboard leegmaken?') && onClear()}>leegmaken</button>
            )}
          </>
        ) : (
          <span className="muted small">Whiteboard: kijk mee. Wie het woord heeft, kan ook tekenen.</span>
        )}
      </div>
      <canvas
        ref={canvas}
        style={{ width: box.w, height: box.h, cursor: canDraw ? 'crosshair' : 'default', touchAction: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
    </div>
  );
}

function paint(ctx, s, box) {
  if (!s.points.length) return;
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = (s.width * box.w) / 1000;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const [x0, y0] = s.points[0];
  ctx.moveTo(x0 * box.w, y0 * box.h);
  if (s.points.length === 1) {
    ctx.arc(x0 * box.w, y0 * box.h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  for (const [x, y] of s.points.slice(1)) ctx.lineTo(x * box.w, y * box.h);
  ctx.stroke();
}
