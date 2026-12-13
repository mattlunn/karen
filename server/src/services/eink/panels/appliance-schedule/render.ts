import { SKRSContext2D } from '@napi-rs/canvas';
import dayjs from '../../../../dayjs';
import { createPanelCanvas, ditherFill, hairline } from '../../render/canvas';
import { ApplianceProfile, PriceWindow, RowPlan } from './plan';

export const WIDTH = 792;
export const HEIGHT = 272;

const MARGIN = 24;
const TIMELINE_START_X = 196;
const TIMELINE_END_X = WIDTH - MARGIN;
const STRIP_Y = 12;
const STRIP_HEIGHT = 24;
const HEADER_HEIGHT = 64;
const ROW_HEIGHT = 68;
const BOX_OFFSET_Y = 14;
const BOX_HEIGHT = 44;
const MIN_AVOID_MINUTES = 30;
const BOLD = '"DejaVu Sans Bold"';
const REGULAR = '"DejaVu Sans"';

export interface AppliancePanelRow {
  profile: ApplianceProfile;
  plan: RowPlan | null;
}

export interface AppliancePanelData {
  now: Date;
  windows: PriceWindow[];
  rows: AppliancePanelRow[];
}

interface Span {
  start: Date;
  end: Date;
}

function drawText(ctx: SKRSContext2D, text: string, x: number, baselineY: number, font: string, align: CanvasTextAlign = 'left', colour = 'black') {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = colour;
  ctx.fillText(text, x, baselineY);
  ctx.fillStyle = 'black';
}

function fittedFont(ctx: SKRSContext2D, text: string, width: number, size: number, minSize: number, family: string): string {
  ctx.font = `${size}px ${family}`;

  while (size > minSize && ctx.measureText(text).width > width) {
    size--;
    ctx.font = `${size}px ${family}`;
  }

  return ctx.font;
}

function formatPct(pct: number): string {
  return pct < 0 ? `▼${-pct}%` : `▲${pct}%`;
}

// Now and the minimum delay are adjacent on the dial, so Now, 3h, 4h reads "Now–4h".
function formatDials(dials: number[], delayMinHours: number): string {
  const label = (dial: number) => (dial === 0 ? 'Now' : `${dial}`);
  const runs: number[][] = [];

  for (const dial of dials) {
    const run = runs.at(-1);
    const previous = run?.at(-1);

    if (run && previous !== undefined && (dial === previous + 1 || (previous === 0 && dial === delayMinHours))) {
      run.push(dial);
    } else {
      runs.push([dial]);
    }
  }

  return runs
    .map(run => (run.length === 1 ? (run[0] === 0 ? 'Now' : `${run[0]}h`) : `${label(run[0])}–${run.at(-1)}h`))
    .join(', ');
}

function drawPriceStrip(ctx: SKRSContext2D, windows: PriceWindow[], xOf: (date: Date) => number) {
  for (const window of windows) {
    const x = xOf(window.start);
    const width = xOf(window.end) - x;

    if (window.band === 'peak') {
      ctx.fillRect(x, STRIP_Y, width, STRIP_HEIGHT);
    } else if (window.band === 'standard') {
      ditherFill(ctx, x, STRIP_Y, width, STRIP_HEIGHT, 3);
    }
  }

  ctx.lineWidth = 1;
  ctx.strokeRect(TIMELINE_START_X + 0.5, STRIP_Y + 0.5, TIMELINE_END_X - TIMELINE_START_X, STRIP_HEIGHT);
}

function drawHourTicks(ctx: SKRSContext2D, now: Date, end: Date, xOf: (date: Date) => number) {
  for (let hour = dayjs(now).add(1, 'hour').startOf('hour'); !hour.isAfter(end); hour = hour.add(1, 'hour')) {
    if (hour.hour() % 2 !== 0) {
      continue;
    }

    const x = xOf(hour.toDate());

    ctx.fillRect(x, STRIP_Y + STRIP_HEIGHT, 1, 5);
    drawText(ctx, hour.format('HH:mm'), x, 56, `13px ${REGULAR}`, 'center');
  }
}

function drawBoxText(ctx: SKRSContext2D, x: number, width: number, boxY: number, line1: string, line2: string, colour: string) {
  const room = width - 10;
  const font1 = fittedFont(ctx, line1, room, 17, 12, BOLD);
  const fitsLine1 = ctx.measureText(line1).width <= room;
  const font2 = fittedFont(ctx, line2, room, 13, 11, REGULAR);
  const fitsLine2 = ctx.measureText(line2).width <= room;

  if (fitsLine1 && fitsLine2) {
    drawText(ctx, line1, x + width / 2, boxY + 21, font1, 'center', colour);
    drawText(ctx, line2, x + width / 2, boxY + 38, font2, 'center', colour);

    return;
  }

  if (x + width + 140 < WIDTH) {
    drawText(ctx, line1, x + width + 6, boxY + 21, `17px ${BOLD}`);
    drawText(ctx, line2, x + width + 6, boxY + 38, `13px ${REGULAR}`);
  } else {
    drawText(ctx, line1, x - 6, boxY + 21, `17px ${BOLD}`, 'right');
    drawText(ctx, line2, x - 6, boxY + 38, `13px ${REGULAR}`, 'right');
  }
}

function trimmedSpan(window: Span, spans: Span[]): Span {
  let { start, end } = window;

  for (const span of spans) {
    if (span.start <= start && span.end > start) {
      start = span.end < end ? span.end : end;
    }

    if (span.start < end && span.end >= end) {
      end = span.start > start ? span.start : start;
    }
  }

  return { start, end };
}

function drawRow(ctx: SKRSContext2D, y0: number, row: AppliancePanelRow, xOf: (date: Date) => number) {
  const { profile, plan } = row;

  drawText(ctx, profile.label, MARGIN, y0 + 28, `17px ${BOLD}`);

  if (plan === null) {
    drawText(ctx, 'No price data', (TIMELINE_START_X + TIMELINE_END_X) / 2, y0 + 40, `17px ${REGULAR}`, 'center');

    return;
  }

  drawText(ctx, `now ${formatPct(plan.nowPctVsBaseline)}`, MARGIN, y0 + 50, `15px ${REGULAR}`);

  const boxY = y0 + BOX_OFFSET_Y;
  const isComposed = profile.fullElapsedDuration !== profile.dialCycleMinutes;
  const recommended = plan.cheap.map(cheap => ({
    cheap,
    start: cheap.equallyCheapOptions[0].start,
    end: cheap.equallyCheapOptions.reduce((latest, o) => (o.end > latest ? o.end : latest), cheap.equallyCheapOptions[0].end),
  }));

  for (const peak of plan.peak) {
    const span = trimmedSpan(peak.window, recommended);

    if (dayjs(span.end).diff(span.start, 'minute') < MIN_AVOID_MINUTES) {
      continue;
    }

    const x = xOf(span.start) + 1;
    const width = xOf(span.end) - 1 - x;
    const dials = formatDials(peak.avoidDialHours, profile.delayMinHours);

    ctx.fillRect(x, boxY, width, BOX_HEIGHT);
    drawText(ctx, dials, x + width / 2, boxY + 21, fittedFont(ctx, dials, width - 8, 17, 11, BOLD), 'center', 'white');
    drawText(ctx, 'avoid', x + width / 2, boxY + 38, `13px ${REGULAR}`, 'center', 'white');
  }

  for (const { cheap, start, end } of recommended) {
    const x = Math.max(xOf(start), TIMELINE_START_X) + 1;
    const width = Math.min(xOf(end), TIMELINE_END_X) - 1 - x;
    const pct = formatPct(cheap.pctVsBaseline);
    const latestBack = dayjs(cheap.equallyCheapOptions.at(-1)!.start).add(profile.dialCycleMinutes, 'minute');

    ctx.fillStyle = 'white';
    ctx.fillRect(x, boxY, width, BOX_HEIGHT);
    ctx.fillStyle = 'black';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, boxY + 1, width - 2, BOX_HEIGHT - 2);
    ctx.lineWidth = 1;
    drawBoxText(ctx, x, width, boxY, formatDials(cheap.equallyCheapOptions.map(o => o.dialHours), profile.delayMinHours), isComposed ? `${pct} · back ~${latestBack.format('HH:mm')}` : pct, 'black');
  }
}

export function renderAppliancePanel(data: AppliancePanelData): Buffer {
  const { ctx, toPng } = createPanelCanvas(WIDTH, HEIGHT);
  const viewEnd = data.windows.at(-1)?.end ?? dayjs(data.now).add(12, 'hour').toDate();
  const xOf = (date: Date) => TIMELINE_START_X + (date.getTime() - data.now.getTime()) / (viewEnd.getTime() - data.now.getTime()) * (TIMELINE_END_X - TIMELINE_START_X);

  drawText(ctx, 'Next 12 hours', MARGIN, 31, `19px ${BOLD}`);
  drawText(ctx, `as of ${dayjs(data.now).format('HH:mm')}`, MARGIN, 54, `13px ${REGULAR}`);
  drawPriceStrip(ctx, data.windows, xOf);
  drawHourTicks(ctx, data.now, viewEnd, xOf);
  hairline(ctx, MARGIN, HEADER_HEIGHT, WIDTH - MARGIN);

  data.rows.forEach((row, i) => {
    const y0 = HEADER_HEIGHT + i * ROW_HEIGHT;

    drawRow(ctx, y0, row, xOf);

    if (i < data.rows.length - 1) {
      hairline(ctx, MARGIN, y0 + ROW_HEIGHT, WIDTH - MARGIN);
    }
  });

  return toPng();
}
