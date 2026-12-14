// SVG-оверлей рисовалок поверх главной панели графика.
// Перерисовка — по rAF-сигнатуре видимого диапазона/масштаба, поэтому рисунки
// следуют за зумом/панорамированием/реалтаймом и не «плывут».
// Черновик поддерживает фигуры на 1/2/3 клика (drawingClicks).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChartAdapter } from './adapter';
import type { Drawing, DrawingKind, DrawingPoint, DrawingTool } from './types';
import {
  DRAWING_STROKE,
  FIB_COLORS,
  FIB_LEVELS,
  FIBEXT_COLORS,
  FIBEXT_LEVELS,
  drawingClicks,
  isDrawingTool,
} from './types';
import { formatPrice } from '../lib/format';

const HANDLE_R = 5;
const HIT_WIDTH = 14;

interface DrawingLayerProps {
  adapter: ChartAdapter;
  drawings: Drawing[];
  selectedId: string | null;
  tool: DrawingTool;
  pricePrecision: number;
  onCreate: (kind: DrawingKind, points: DrawingPoint[], text?: string) => void;
  onSelect: (id: string | null) => void;
  onErase: (id: string) => void;
  onDragStart: () => void;
  onDragMove: (id: string, points: DrawingPoint[]) => void;
}

interface LocalPoint {
  x: number;
  y: number;
}

interface DraftState {
  kind: DrawingKind;
  points: DrawingPoint[];
  cursor: DrawingPoint | null;
}

interface TextDraft {
  x: number;
  y: number;
  point: DrawingPoint;
  value: string;
}

/** Плазкая обводка для hit-area. */
function hitProps(onDown: (e: React.PointerEvent) => void, cursor: string) {
  return {
    stroke: 'transparent',
    strokeWidth: HIT_WIDTH,
    fill: 'none',
    pointerEvents: 'stroke' as const,
    style: { cursor },
    onPointerDown: onDown,
  };
}

/** Экранные координаты точки рисунка. */
function screenPt(adapter: ChartAdapter, p: DrawingPoint): { x: number; y: number } | null {
  const x = adapter.timeToX(p.time);
  const y = adapter.priceToY(p.price);
  if (x === null || y === null) return null;
  return { x, y };
}

/** Δ времени в человекочитаемом виде (часы/дни). */
function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}д ${h}ч`;
  if (h > 0) return `${h}ч ${m}м`;
  if (m > 0) return `${m}м`;
  return `${s}с`;
}

/** «1 бар / 2 бара / 5 баров». */
function barsLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} бар`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} бара`;
  return `${n} баров`;
}

/** Знаковое число с фиксированной точностью. */
function signed(value: number, digits: number): string {
  const s = value >= 0 ? '+' : '−';
  return s + Math.abs(value).toFixed(digits);
}

// ------------------------------------------------------------------ фигуры

/** Расширение Фибоначчи по тренду: ломаная A→B→C + уровни от x(C) до правого края. */
function fibExtShape(
  adapter: ChartAdapter,
  pts: DrawingPoint[],
  pricePrecision: number,
  dashed: boolean,
): JSX.Element[] {
  const nodes: JSX.Element[] = [];
  if (pts.length < 2) return nodes;
  const dash = dashed ? ' 4 3' : undefined;
  const coords = pts.map((p) => screenPt(adapter, p));
  const visible = coords.filter((c): c is { x: number; y: number } => c !== null);

  // Пунктирная ломаная A→B→C.
  if (visible.length >= 2) {
    nodes.push(
      <polyline
        key="poly"
        points={visible.map((c) => `${c.x},${c.y}`).join(' ')}
        fill="none"
        stroke={DRAWING_STROKE}
        strokeWidth={1.2}
        strokeDasharray={dash}
        opacity={0.9}
      />,
    );
  }
  // Вертикальные пунктиры в A/B/C.
  coords.forEach((c, i) => {
    if (!c) return;
    nodes.push(
      <line
        key={`v${i}`}
        x1={c.x}
        y1={0}
        x2={c.x}
        y2={adapter.height}
        stroke={DRAWING_STROKE}
        strokeWidth={1}
        strokeDasharray="3 3"
        opacity={0.28}
      />,
    );
  });

  if (pts.length < 3) return nodes;
  const [a, b, c] = pts;
  const cS = coords[2];
  const startX = cS ? cS.x : 0;
  const swing = b.price - a.price;

  FIBEXT_LEVELS.forEach((level, i) => {
    const price = c.price + swing * level;
    const y = adapter.priceToY(price);
    if (y === null) return;
    const color = FIBEXT_COLORS[i];
    // Заливка между соседними уровнями.
    if (i > 0) {
      const prevY = adapter.priceToY(c.price + swing * FIBEXT_LEVELS[i - 1]);
      if (prevY !== null && Math.abs(prevY - y) > 0.5) {
        nodes.push(
          <rect
            key={`f${i}`}
            x={startX}
            y={Math.min(y, prevY)}
            width={Math.max(adapter.width - startX, 0)}
            height={Math.abs(prevY - y)}
            fill={color}
            opacity={0.05}
          />,
        );
      }
    }
    nodes.push(
      <line
        key={`l${i}`}
        x1={startX}
        y1={y}
        x2={adapter.width}
        y2={y}
        stroke={color}
        strokeWidth={1.3}
        strokeDasharray={dash}
      />,
    );
    nodes.push(
      <text
        key={`t${i}`}
        x={adapter.width - 6}
        y={y + 3.5}
        textAnchor="end"
        fontSize={10.5}
        fill={color}
        paintOrder="stroke"
        stroke="#131722"
        strokeWidth={3.5}
        strokeLinejoin="round"
        fontWeight={600}
      >
        {`${level}  ${formatPrice(price, pricePrecision)}`}
      </text>,
    );
  });
  return nodes;
}

/** Параллельный канал: базовая линия A→B до краёв + параллель через C. */
function channelLines(
  adapter: ChartAdapter,
  pts: DrawingPoint[],
): {
  baseLeft: { x: number; y: number };
  baseRight: { x: number; y: number };
  parLeft: { x: number; y: number } | null;
  parRight: { x: number; y: number } | null;
} | null {
  const a = screenPt(adapter, pts[0]);
  const b = screenPt(adapter, pts[1]);
  const c = pts.length >= 3 ? screenPt(adapter, pts[2]) : null;
  if (!a || !b) return null;
  const w = adapter.width;

  if (Math.abs(b.x - a.x) < 0.001) {
    // Вертикальный базовый канал.
    return {
      baseLeft: { x: a.x, y: 0 },
      baseRight: { x: a.x, y: adapter.height },
      parLeft: c ? { x: c.x, y: 0 } : null,
      parRight: c ? { x: c.x, y: adapter.height } : null,
    };
  }
  const slope = (b.y - a.y) / (b.x - a.x);
  return {
    baseLeft: { x: 0, y: a.y + slope * (0 - a.x) },
    baseRight: { x: w, y: a.y + slope * (w - a.x) },
    parLeft: c ? { x: 0, y: c.y + slope * (0 - c.x) } : null,
    parRight: c ? { x: w, y: c.y + slope * (w - c.x) } : null,
  };
}

/** Параллельный канал: базовая линия A→B до краёв + параллель через C. */
function channelShape(adapter: ChartAdapter, pts: DrawingPoint[], dashed: boolean): JSX.Element[] {
  const nodes: JSX.Element[] = [];
  if (pts.length < 2) return nodes;
  const dash = dashed ? ' 4 3' : undefined;
  const lines = channelLines(adapter, pts);
  if (!lines) return nodes;
  const { baseLeft, baseRight, parLeft, parRight } = lines;

  // Заливка между линиями.
  if (parLeft && parRight) {
    nodes.push(
      <polygon
        key="fill"
        points={`${baseLeft.x},${baseLeft.y} ${baseRight.x},${baseRight.y} ${parRight.x},${parRight.y} ${parLeft.x},${parLeft.y}`}
        fill={dashed ? 'rgba(41,98,255,0.05)' : 'rgba(41,98,255,0.07)'}
      />,
    );
  }
  nodes.push(
    <line
      key="base"
      x1={baseLeft.x}
      y1={baseLeft.y}
      x2={baseRight.x}
      y2={baseRight.y}
      stroke={DRAWING_STROKE}
      strokeWidth={1.6}
      strokeDasharray={dash}
    />,
  );
  if (parLeft && parRight) {
    nodes.push(
      <line
        key="par"
        x1={parLeft.x}
        y1={parLeft.y}
        x2={parRight.x}
        y2={parRight.y}
        stroke={DRAWING_STROKE}
        strokeWidth={1.6}
        strokeDasharray={dash}
      />,
    );
    // Центральная пунктирная линия.
    const mid = (p: { x: number; y: number }, q: { x: number; y: number }) => ({
      x: p.x,
      y: (p.y + q.y) / 2,
    });
    const m1 = mid(baseLeft, parLeft);
    const m2 = mid(baseRight, parRight);
    nodes.push(
      <line
        key="mid"
        x1={m1.x}
        y1={m1.y}
        x2={m2.x}
        y2={m2.y}
        stroke={DRAWING_STROKE}
        strokeWidth={1}
        strokeDasharray="2 4"
        opacity={0.55}
      />,
    );
  }
  return nodes;
}

/** Линейка: отрезок со стрелками, направляющие и плашка с Δ цены/%/времени/баров. */
function rulerShape(
  adapter: ChartAdapter,
  pts: DrawingPoint[],
  pricePrecision: number,
  barSec: number,
  dashed: boolean,
): JSX.Element[] {
  const nodes: JSX.Element[] = [];
  if (pts.length < 2) return nodes;
  const a = screenPt(adapter, pts[0]);
  const b = screenPt(adapter, pts[1]);
  if (!a || !b) return nodes;
  const dash = dashed ? ' 4 3' : undefined;
  const arrow = 'url(#ruler-arrowhead)';

  // Направляющие: A → (xB, yA) → B (прямоугольный путь).
  nodes.push(
    <polyline
      key="guide"
      points={`${a.x},${a.y} ${b.x},${a.y} ${b.x},${b.y}`}
      fill="none"
      stroke="#787b86"
      strokeWidth={1}
      strokeDasharray={dash ?? '3 3'}
      opacity={0.65}
    />,
  );
  // Основной отрезок со стрелками на обоих концах.
  nodes.push(
    <line
      key="line"
      x1={a.x}
      y1={a.y}
      x2={b.x}
      y2={b.y}
      stroke={DRAWING_STROKE}
      strokeWidth={1.6}
      strokeDasharray={dash}
      markerStart={arrow}
      markerEnd={arrow}
    />,
  );

  // Плашка с измерениями.
  const dPrice = pts[1].price - pts[0].price;
  const dPct = pts[0].price !== 0 ? (dPrice / pts[0].price) * 100 : 0;
  const dTime = Math.abs(pts[1].time - pts[0].time);
  const bars = barSec > 0 ? Math.round(dTime / barSec) : 0;
  const up = dPrice >= 0;
  const line1 = `${signed(dPrice, pricePrecision)} (${signed(dPct, 2)}%)`;
  const line2 = `${formatDuration(dTime)} · ${barsLabel(bars)}`;
  const plateW = Math.max(line1.length, line2.length) * 6.4 + 16;
  const plateH = 33;
  let px = (a.x + b.x) / 2 - plateW / 2;
  let py = (a.y + b.y) / 2 - plateH - 10;
  px = Math.max(4, Math.min(px, adapter.width - plateW - 4));
  py = Math.max(4, Math.min(py, adapter.height - plateH - 4));
  nodes.push(
    <g key="plate" pointerEvents="none">
      <rect
        x={px}
        y={py}
        width={plateW}
        height={plateH}
        rx={4}
        fill="rgba(19,23,34,0.92)"
        stroke={up ? 'rgba(38,166,154,0.55)' : 'rgba(239,83,80,0.55)'}
      />
      <text x={px + 8} y={py + 14} fontSize={11} fontWeight={700} fill={up ? '#26a69a' : '#ef5350'}>
        {line1}
      </text>
      <text x={px + 8} y={py + 27} fontSize={10} fill="#d1d4dc">
        {line2}
      </text>
    </g>,
  );
  return nodes;
}

// -------------------------------------------------------------- компонент

export function DrawingLayer({
  adapter,
  drawings,
  selectedId,
  tool,
  pricePrecision,
  onCreate,
  onSelect,
  onErase,
  onDragStart,
  onDragMove,
}: DrawingLayerProps) {
  const [, setFrame] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const drawingMode = isDrawingTool(tool);

  draftRef.current = draft;

  // Перерисовка при изменении вида графика (пан/зум/масштаб цены/ресайз).
  useEffect(() => {
    let raf = 0;
    let last = '';
    const loop = () => {
      const sig = adapter.signature();
      if (sig !== last) {
        last = sig;
        setFrame((f) => f + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [adapter]);

  // Смена инструмента отменяет начатый рисунок.
  useEffect(() => {
    setDraft(null);
    if (tool !== 'text') setTextDraft(null);
  }, [tool]);

  const local = useCallback((e: { clientX: number; clientY: number }): LocalPoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) };
  }, []);

  const dataFromScreen = useCallback(
    (p: LocalPoint, snap = false): DrawingPoint | null => {
      const time = adapter.xToTime(p.x);
      const price = adapter.yToPrice(p.y);
      if (time === null || price === null) return null;
      return { time: snap ? adapter.snapTime(time) : time, price };
    },
    [adapter],
  );

  // Клики в режиме рисования: 1/2/3 точки на фигуру (drawingClicks).
  const onLayerPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!drawingMode) return;
      const p = local(e);
      const data = dataFromScreen(p);
      if (!data) return;
      const snappedTime = tool === 'hline' || tool === 'text' ? data.time : adapter.snapTime(data.time);
      const point: DrawingPoint = { time: snappedTime, price: data.price };

      if (tool === 'text') {
        setTextDraft({ x: p.x, y: p.y, point, value: '' });
        return;
      }
      if (tool === 'hline') {
        onCreate('hline', [point]);
        return;
      }
      const current = draftRef.current;
      if (!current) {
        setDraft({ kind: tool as DrawingKind, points: [point], cursor: null });
        return;
      }
      const nextPoints = [...current.points, point];
      if (nextPoints.length >= drawingClicks(current.kind)) {
        onCreate(current.kind, nextPoints);
        setDraft(null);
      } else {
        setDraft({ ...current, points: nextPoints, cursor: null });
      }
    },
    [adapter, dataFromScreen, drawingMode, local, onCreate, tool],
  );

  // Превью при движении мыши в режиме рисования + кроссхэйр графика.
  useEffect(() => {
    if (!drawingMode) return;
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      const data = dataFromScreen(p, true);
      if (!data) return;
      adapter.setCrosshair(data.price, data.time);
      if (draftRef.current) {
        setDraft((d) => (d ? { ...d, cursor: data } : d));
      }
    };
    const onLeave = () => adapter.clearCrosshair();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      adapter.clearCrosshair();
    };
  }, [adapter, dataFromScreen, drawingMode, local, tool]);

  // Перетаскивание рисунка/маркера (режим выбора).
  const startDrag = useCallback(
    (e: React.PointerEvent, drawing: Drawing, handleIndex: number | null) => {
      if (tool === 'eraser') {
        onErase(drawing.id);
        return;
      }
      if (tool !== 'cursor') return;
      e.stopPropagation();
      onSelect(drawing.id);
      const startData = dataFromScreen(local(e));
      if (!startData) return;
      const original = drawing.points.map((p) => ({ ...p }));
      let batchStarted = false;
      let lastPoints = original;

      const onMove = (ev: PointerEvent) => {
        const cur = dataFromScreen(local(ev));
        if (!cur) return;
        if (!batchStarted) {
          batchStarted = true;
          onDragStart();
        }
        const dTime = cur.time - startData.time;
        const dPrice = cur.price - startData.price;
        let next: DrawingPoint[];
        if (handleIndex === null) {
          next = original.map((p) => ({ time: p.time + dTime, price: p.price + dPrice }));
        } else {
          next = original.map((p, i) =>
            i === handleIndex ? { time: p.time + dTime, price: p.price + dPrice } : { ...p },
          );
        }
        lastPoints = next;
        onDragMove(drawing.id, next);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        // Финальная запись с историей: один шаг undo на перетаскивание.
        onDragMove(drawing.id, lastPoints);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [dataFromScreen, local, onDragMove, onDragStart, onErase, onSelect, tool],
  );

  // ---- Рендер рисунка ----
  const renderDrawing = (d: Drawing, selected: boolean) => {
    const strokeW = selected ? 2.5 : 1.6;
    const color = DRAWING_STROKE;
    const cursor = tool === 'eraser' ? 'not-allowed' : 'move';
    const nodes: JSX.Element[] = [];

    if (d.kind === 'hline') {
      const y = adapter.priceToY(d.points[0].price);
      if (y === null) return null;
      nodes.push(
        <line key="l" x1={0} y1={y} x2={adapter.width} y2={y} stroke={color} strokeWidth={strokeW} />,
      );
      nodes.push(
        <g key="hit" {...hitProps((e) => startDrag(e, d, null), cursor)}>
          <line x1={0} y1={y} x2={adapter.width} y2={y} />
        </g>,
      );
      const label = formatPrice(d.points[0].price, pricePrecision);
      const labelW = label.length * 6.6 + 10;
      nodes.push(
        <g key="lbl" pointerEvents="none">
          <rect x={adapter.width - labelW} y={y - 9} width={labelW} height={18} rx={3} fill={color} opacity={selected ? 1 : 0.85} />
          <text x={adapter.width - labelW / 2} y={y + 3.5} textAnchor="middle" fontSize={10.5} fill="#fff" fontFamily="inherit">
            {label}
          </text>
        </g>,
      );
      return nodes;
    }

    const x1 = adapter.timeToX(d.points[0].time);
    const y1 = adapter.priceToY(d.points[0].price);
    if (x1 === null || y1 === null) return null;

    if (d.kind === 'text') {
      const fontSize = 13;
      const w = (d.text?.length ?? 0) * fontSize * 0.62 + 8;
      const h = fontSize + 6;
      nodes.push(
        <text
          key="t"
          x={x1 + 4}
          y={y1 - 4}
          fontSize={fontSize}
          fill={color}
          fontWeight={600}
          paintOrder="stroke"
          stroke="#131722"
          strokeWidth={4}
          strokeLinejoin="round"
          pointerEvents="none"
        >
          {d.text ?? ''}
        </text>,
      );
      nodes.push(
        <rect
          key="hit"
          x={x1}
          y={y1 - h - 4}
          width={Math.max(w, 16)}
          height={h + 6}
          fill="transparent"
          pointerEvents="all"
          style={{ cursor }}
          onPointerDown={(e) => startDrag(e, d, null)}
        />,
      );
      return nodes;
    }

    // ---- Фигуры на 3 точки (расширение Фибоначчи, канал) и линейка ----
    if (d.kind === 'fibext' && d.points.length >= 2) {
      nodes.push(...fibExtShape(adapter, d.points, pricePrecision, false));
      if (d.points.length >= 3) {
        const hitPts = d.points
          .map((p) => screenPt(adapter, p))
          .filter((c): c is { x: number; y: number } => c !== null)
          .map((c) => `${c.x},${c.y}`)
          .join(' ');
        nodes.push(
          <polyline key="hit" points={hitPts} {...hitProps((e) => startDrag(e, d, null), cursor)} />,
        );
      } else {
        const p2 = screenPt(adapter, d.points[1]);
        if (p2) {
          nodes.push(
            <g key="hit" {...hitProps((e) => startDrag(e, d, null), cursor)}>
              <line x1={x1} y1={y1} x2={p2.x} y2={p2.y} />
            </g>,
          );
        }
      }
    } else if (d.kind === 'channel' && d.points.length >= 2) {
      nodes.push(...channelShape(adapter, d.points, false));
      const p2 = screenPt(adapter, d.points[1]);
      if (p2) {
        nodes.push(
          <g key="hitbase" {...hitProps((e) => startDrag(e, d, null), cursor)}>
            <line x1={x1} y1={y1} x2={p2.x} y2={p2.y} />
          </g>,
        );
      }
      const p3 = d.points.length >= 3 ? screenPt(adapter, d.points[2]) : null;
      if (p3) {
        nodes.push(
          <g key="hitpar" {...hitProps((e) => startDrag(e, d, null), cursor)}>
            <line x1={p3.x} y1={p3.y} x2={p3.x + (p2 ? p2.x - x1 : 0)} y2={p3.y + (p2 ? p2.y - y1 : 0)} />
          </g>,
        );
      }
      // Тело канала: видимая полоса между линиями (до краёв) ловит клики.
      const band = channelLines(adapter, d.points);
      if (band && band.parLeft && band.parRight) {
        const { baseLeft, baseRight, parLeft, parRight } = band;
        nodes.push(
          <polygon
            key="hitbody"
            points={`${baseLeft.x},${baseLeft.y} ${baseRight.x},${baseRight.y} ${parRight.x},${parRight.y} ${parLeft.x},${parLeft.y}`}
            fill="transparent"
            pointerEvents="all"
            style={{ cursor }}
            onPointerDown={(e) => startDrag(e, d, null)}
          />,
        );
      }
    } else if (d.kind === 'ruler' && d.points.length >= 2) {
      nodes.push(...rulerShape(adapter, d.points, pricePrecision, adapter.intervalSeconds(), false));
      const p2 = screenPt(adapter, d.points[1]);
      if (p2) {
        nodes.push(
          <g key="hit" {...hitProps((e) => startDrag(e, d, null), cursor)}>
            <line x1={x1} y1={y1} x2={p2.x} y2={p2.y} />
          </g>,
        );
      }
    }

    if (d.points.length < 2) return null;
    const x2 = adapter.timeToX(d.points[1].time);
    const y2 = adapter.priceToY(d.points[1].price);
    if (x2 === null || y2 === null) return null;

    if (d.kind === 'trendline' || d.kind === 'ray') {
      let ex2 = x2;
      let ey2 = y2;
      if (d.kind === 'ray' && x2 !== x1) {
        const targetX = x2 > x1 ? adapter.width : 0;
        const t = (targetX - x1) / (x2 - x1);
        ex2 = targetX;
        ey2 = y1 + (y2 - y1) * t;
      }
      nodes.push(
        <line key="l" x1={x1} y1={y1} x2={ex2} y2={ey2} stroke={color} strokeWidth={strokeW} />,
      );
      nodes.push(
        <g key="hit" {...hitProps((e) => startDrag(e, d, null), cursor)}>
          <line x1={x1} y1={y1} x2={ex2} y2={ey2} />
        </g>,
      );
    } else if (d.kind === 'rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      nodes.push(
        <rect key="r" x={rx} y={ry} width={rw} height={rh} fill="rgba(41,98,255,0.08)" stroke={color} strokeWidth={strokeW} />,
      );
      nodes.push(
        <rect
          key="hit"
          x={rx}
          y={ry}
          width={rw}
          height={rh}
          fill="transparent"
          stroke="transparent"
          strokeWidth={HIT_WIDTH}
          pointerEvents="all"
          style={{ cursor }}
          onPointerDown={(e) => startDrag(e, d, null)}
        />,
      );
    } else if (d.kind === 'fib') {
      const leftX = Math.min(x1, x2);
      const rightX = Math.max(x1, x2);
      const p2p = d.points[1];
      const p1p = d.points[0];
      FIB_LEVELS.forEach((level, i) => {
        const price = p2p.price + (p1p.price - p2p.price) * level;
        const y = adapter.priceToY(price);
        if (y === null) return;
        const c = FIB_COLORS[i];
        const fillTop = i === 0 ? y : adapter.priceToY(p2p.price + (p1p.price - p2p.price) * FIB_LEVELS[i - 1]);
        nodes.push(
          <g key={`lv${i}`} pointerEvents="none">
            {fillTop !== null && i > 0 && (
              <rect x={leftX} y={Math.min(y, fillTop)} width={rightX - leftX} height={Math.abs(fillTop - y)} fill={c} opacity={0.06} />
            )}
            <line x1={leftX} y1={y} x2={rightX} y2={y} stroke={c} strokeWidth={1.4} />
            <text x={rightX + 5} y={y + 3.5} fontSize={10.5} fill={c} paintOrder="stroke" stroke="#131722" strokeWidth={3.5} fontWeight={600}>
              {`${level}  ${formatPrice(price, pricePrecision)}`}
            </text>
          </g>,
        );
      });
      nodes.push(
        <rect
          key="hit"
          x={leftX}
          y={Math.min(y1, y2)}
          width={rightX - leftX}
          height={Math.abs(y2 - y1)}
          fill="transparent"
          pointerEvents="all"
          style={{ cursor }}
          onPointerDown={(e) => startDrag(e, d, null)}
        />,
      );
    }

    // Маркеры выделения.
    if (selected) {
      d.points.forEach((p, i) => {
        const hx = adapter.timeToX(p.time);
        const hy = adapter.priceToY(p.price);
        if (hx === null || hy === null) return;
        nodes.push(
          <circle
            key={`h${i}`}
            cx={hx}
            cy={hy}
            r={HANDLE_R}
            fill="#fff"
            stroke={DRAWING_STROKE}
            strokeWidth={1.5}
            pointerEvents="all"
            style={{ cursor: 'move' }}
            onPointerDown={(e) => startDrag(e, d, i)}
          />,
        );
      });
    }
    return nodes;
  };

  // Превью создаваемого рисунка (draft: зафиксированные точки + курсор).
  const renderDraft = () => {
    if (!draft || draft.points.length === 0) return null;
    const pts = draft.points;
    const full = draft.cursor ? [...pts, draft.cursor] : pts;
    const nodes: JSX.Element[] = [];

    if (full.length >= 2) {
      if (draft.kind === 'fibext') {
        nodes.push(...fibExtShape(adapter, full.slice(0, 3), pricePrecision, true));
      } else if (draft.kind === 'channel') {
        nodes.push(...channelShape(adapter, full.slice(0, 3), true));
      } else if (draft.kind === 'ruler') {
        nodes.push(...rulerShape(adapter, full.slice(0, 2), pricePrecision, adapter.intervalSeconds(), true));
      } else {
        const p1 = screenPt(adapter, pts[0]);
        const p2 = screenPt(adapter, full[1]);
        if (p1 && p2) {
          if (draft.kind === 'trendline' || draft.kind === 'ray') {
            let ex2 = p2.x;
            let ey2 = p2.y;
            if (draft.kind === 'ray' && p2.x !== p1.x) {
              const targetX = p2.x > p1.x ? adapter.width : 0;
              const t = (targetX - p1.x) / (p2.x - p1.x);
              ex2 = targetX;
              ey2 = p1.y + (p2.y - p1.y) * t;
            }
            nodes.push(
              <line key="dl" x1={p1.x} y1={p1.y} x2={ex2} y2={ey2} stroke={DRAWING_STROKE} strokeWidth={1.6} strokeDasharray="4 3" />,
            );
          } else if (draft.kind === 'rect') {
            nodes.push(
              <rect key="dr" x={Math.min(p1.x, p2.x)} y={Math.min(p1.y, p2.y)} width={Math.abs(p2.x - p1.x)} height={Math.abs(p2.y - p1.y)} fill="rgba(41,98,255,0.08)" stroke={DRAWING_STROKE} strokeWidth={1.4} strokeDasharray="4 3" />,
            );
          } else if (draft.kind === 'fib') {
            const leftX = Math.min(p1.x, p2.x);
            const rightX = Math.max(p1.x, p2.x);
            FIB_LEVELS.forEach((level, i) => {
              const price = full[1].price + (full[0].price - full[1].price) * level;
              const y = adapter.priceToY(price);
              if (y === null) return;
              nodes.push(
                <line key={i} x1={leftX} y1={y} x2={rightX} y2={y} stroke={FIB_COLORS[i]} strokeWidth={1} strokeDasharray="4 3" />,
              );
            });
          }
        }
      }
    }

    const draftCursor = draft.cursor;
    const cursorCircle = (p: DrawingPoint) => {
      const c = screenPt(adapter, p);
      if (!c) return null;
      return <circle cx={c.x} cy={c.y} r={3.5} fill="none" stroke={DRAWING_STROKE} strokeWidth={1.5} />;
    };

    return (
      <g pointerEvents="none">
        {nodes}
        {pts.map((p, i) => {
          const c = screenPt(adapter, p);
          if (!c) return null;
          return <circle key={`p${i}`} cx={c.x} cy={c.y} r={3.5} fill={DRAWING_STROKE} />;
        })}
        {draftCursor && cursorCircle(draftCursor)}
      </g>
    );
  };

  const ordered = [...drawings.filter((d) => d.id !== selectedId)];
  const selectedDrawing = drawings.find((d) => d.id === selectedId);
  if (selectedDrawing) ordered.push(selectedDrawing);

  return (
    <div className="drawing-layer-wrap" style={{ width: adapter.width, height: adapter.height }}>
      <svg
        ref={svgRef}
        className="drawing-layer"
        width={adapter.width}
        height={adapter.height}
        style={{ pointerEvents: 'none' }}
      >
        <defs>
          <marker
            id="ruler-arrowhead"
            markerWidth="9"
            markerHeight="9"
            viewBox="0 0 9 9"
            refX="7.5"
            refY="4.5"
            orient="auto-start-reverse"
            markerUnits="userSpaceOnUse"
          >
            <path d="M0.5,0.5 L8,4.5 L0.5,8.5 Z" fill={DRAWING_STROKE} />
          </marker>
        </defs>
        {drawingMode && (
          <rect
            x={0}
            y={0}
            width={adapter.width}
            height={adapter.height}
            fill="transparent"
            pointerEvents="all"
            style={{ cursor: tool === 'text' ? 'text' : 'crosshair' }}
            onPointerDown={onLayerPointerDown}
          />
        )}
        {ordered.map((d) => {
          const nodes = renderDrawing(d, d.id === selectedId);
          return nodes ? <g key={d.id}>{nodes}</g> : null;
        })}
        {renderDraft()}
      </svg>
      {textDraft && (
        <input
          className="drawing-text-input"
          style={{
            left: textDraft.x,
            top: Math.max(2, Math.min(textDraft.y - 26, adapter.height - 34)),
          }}
          value={textDraft.value}
          placeholder="Текст…"
          autoFocus
          spellCheck={false}
          onChange={(e) => setTextDraft((t) => (t ? { ...t, value: e.target.value } : t))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && textDraft.value.trim()) {
              onCreate('text', [textDraft.point], textDraft.value.trim());
              setTextDraft(null);
            } else if (e.key === 'Escape') {
              setTextDraft(null);
            }
            e.stopPropagation();
          }}
          onBlur={() => setTextDraft(null)}
          onPointerDown={(e) => e.stopPropagation()}
        />
      )}
    </div>
  );
}
