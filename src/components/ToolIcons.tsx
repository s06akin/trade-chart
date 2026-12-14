// Кастомные SVG-иконки инструментов рисования в стиле панели TradingView.
// 24×24 viewBox, размер задаёт CSS (.tool-icon, 20–21 px), цвет наследуется
// через currentColor — никаких хардкодных цветов. Только для инструментов:
// Undo/Redo/Trash/ластик остаются на lucide-react.

import type { SVGProps } from 'react';

function IconSvg({ children, ...rest }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Малый залитый квадратик-хэндл с центром в (cx, cy). */
function handleSquare(cx: number, cy: number, size = 2.4): JSX.Element {
  const half = size / 2;
  return (
    <rect
      x={cx - half}
      y={cy - half}
      width={size}
      height={size}
      fill="currentColor"
      stroke="none"
    />
  );
}

/** Курсор / выбор: залитая стрелка-указатель. */
export function CursorIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M6 3.5 L18.5 11.2 L12.6 12.6 L9.8 19.5 Z" fill="currentColor" stroke="none" />
    </IconSvg>
  );
}

/** Кроссхэйр: окружность + 4 луча до краёв. */
export function CrosshairIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <circle cx={12} cy={12} r={3.2} />
      <line x1={2.5} y1={12} x2={7} y2={12} />
      <line x1={17} y1={12} x2={21.5} y2={12} />
      <line x1={12} y1={2.5} x2={12} y2={7} />
      <line x1={12} y1={17} x2={12} y2={21.5} />
    </IconSvg>
  );
}

/** Линия тренда: диагональ с квадратными хэндлами на концах. */
export function TrendlineIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <line x1={5} y1={18} x2={19} y2={6} />
      {handleSquare(5, 18)}
      {handleSquare(19, 6)}
    </IconSvg>
  );
}

/** Горизонтальная линия с хэндлом в центре. */
export function HLineIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <line x1={3} y1={12} x2={21} y2={12} />
      {handleSquare(12, 12)}
    </IconSvg>
  );
}

/** Луч: точка в начале, стрелка на конце. */
export function RayIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <line x1={5} y1={19} x2={20.5} y2={5.6} />
      <circle cx={5} cy={19} r={1.9} fill="currentColor" stroke="none" />
      {/* стрелка на конце: два штриха от острия */}
      <line x1={20.5} y1={5.6} x2={16.6} y2={6} />
      <line x1={20.5} y1={5.6} x2={20.1} y2={9.5} />
    </IconSvg>
  );
}

/** Прямоугольник. */
export function RectIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <rect x={4} y={6} width={16} height={12} rx={0.5} />
    </IconSvg>
  );
}

/** Уровни Фибоначчи: вертикаль + «лесенка» горизонтальных уровней. */
export function FibIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <line x1={5.5} y1={4.5} x2={5.5} y2={19.5} />
      <line x1={5.5} y1={5} x2={20.5} y2={5} />
      <line x1={5.5} y1={8.5} x2={16.5} y2={8.5} />
      <line x1={5.5} y1={12} x2={19.5} y2={12} />
      <line x1={5.5} y1={15.5} x2={15.5} y2={15.5} />
      <line x1={5.5} y1={19} x2={20.5} y2={19} />
    </IconSvg>
  );
}

/** Текст: крупная «T». */
export function TextIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <line x1={5} y1={6} x2={19} y2={6} />
      <line x1={12} y1={6} x2={12} y2={19} />
      <line x1={9.5} y1={19} x2={14.5} y2={19} />
    </IconSvg>
  );
}

/** Расширение Фибоначчи по тренду: ломаная A→B→C с якорями + уровни справа. */
export function FibExtIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <polyline points="4,18 9,7 14,12" />
      {handleSquare(4, 18, 2.2)}
      {handleSquare(9, 7, 2.2)}
      {handleSquare(14, 12, 2.2)}
      <g strokeDasharray="2 2">
        <line x1={14} y1={7} x2={21} y2={7} />
        <line x1={14} y1={10.5} x2={21} y2={10.5} />
        <line x1={14} y1={14} x2={21} y2={14} />
        <line x1={14} y1={17.5} x2={21} y2={17.5} />
      </g>
    </IconSvg>
  );
}

/** Параллельный канал: две параллельные диагонали с полупрозрачной полосой между ними. */
export function ChannelIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      {/* заливка-полоса между границами канала (рисуется до линий) */}
      <polygon
        points="3.5,16.5 14.5,2.5 18.5,7.5 7.5,21.5"
        fill="currentColor"
        stroke="none"
        opacity={0.18}
      />
      {/* верхняя и нижняя границы канала */}
      <line x1={3.5} y1={16.5} x2={14.5} y2={2.5} />
      <line x1={7.5} y1={21.5} x2={18.5} y2={7.5} />
    </IconSvg>
  );
}

/** Линейка: наклонный корпус с делениями вдоль края, без стрелок. */
export function RulerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <g transform="rotate(45 12 12)">
        {/* корпус: длинная узкая пластина, идёт из левого нижнего в правый верхний */}
        <rect x={8.25} y={2.5} width={7.5} height={19} rx={1.4} />
        {/* деления от левого края корпуса: чередование коротких и длинных */}
        <line x1={8.25} y1={5.5} x2={13} y2={5.5} />
        <line x1={8.25} y1={8.5} x2={11} y2={8.5} />
        <line x1={8.25} y1={11.5} x2={13} y2={11.5} />
        <line x1={8.25} y1={14.5} x2={11} y2={14.5} />
        <line x1={8.25} y1={17.5} x2={13} y2={17.5} />
      </g>
    </IconSvg>
  );
}
