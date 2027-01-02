import { SKRSContext2D } from '@napi-rs/canvas';
import dayjs from '../../../../dayjs';
import { createPanelCanvas } from '../../render/canvas';
import { AppliancePlan, DialSetting, WashBeforeDryStep } from './plan';

// The display's own (landscape) size. It hangs turned 90 degrees clockwise.
export const WIDTH = 792;
export const HEIGHT = 272;

const PORTRAIT_WIDTH = HEIGHT;
const MARGIN = 16;
const STEP_TEXT_X = 60;
const CHECKBOX_SIZE = 27;

interface Step {
  isDone: boolean;
  title: string;
  instruction: string;
  dial?: DialSetting;
}

function formatTime(date: Date): string {
  return dayjs(date).format('HH:mm');
}

function formatDial({ dialHours }: DialSetting): string {
  if (dialHours === 0) {
    return 'Start';
  }

  return `${dialHours}h`;
}

function drawText(ctx: SKRSContext2D, text: string, x: number, baselineY: number, font: string) {
  ctx.font = font;
  ctx.fillText(text, x, baselineY);
}

function drawSectionHeading(ctx: SKRSContext2D, top: number, label: string) {
  ctx.fillRect(0, top, PORTRAIT_WIDTH, 44);
  ctx.fillStyle = 'white';
  drawText(ctx, label, MARGIN, top + 31, '24px "DejaVu Sans Bold"');
  ctx.fillStyle = 'black';
}

function drawCheckbox(ctx: SKRSContext2D, x: number, y: number, isChecked: boolean) {
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, CHECKBOX_SIZE, CHECKBOX_SIZE);

  if (isChecked) {
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x + 5, y + 14);
    ctx.lineTo(x + 12, y + 21);
    ctx.lineTo(x + 23, y + 5);
    ctx.stroke();
  }
}

function drawStep(ctx: SKRSContext2D, top: number, step: Step) {
  drawCheckbox(ctx, MARGIN + 1.5, top + 3.5, step.isDone);
  drawText(ctx, step.title, STEP_TEXT_X, top + 25, '23px "DejaVu Sans Bold"');
  drawText(ctx, step.instruction, STEP_TEXT_X, top + 54, '20px "DejaVu Sans"');

  if (step.dial !== undefined) {
    drawText(ctx, formatDial(step.dial), STEP_TEXT_X, top + 108, '52px "DejaVu Sans Bold"');
    drawText(ctx, `Done ${formatTime(step.dial.finishesAt)}`, STEP_TEXT_X, top + 140, '20px "DejaVu Sans"');
  }
}

function toWashBeforeDryStep(wash: WashBeforeDryStep): Step {
  switch (wash.status) {
    case 'TO_SET':
      return { isDone: false, title: 'Now', instruction: 'Set washer to', dial: wash };
    case 'RUNNING':
      return { isDone: false, title: 'Washing', instruction: `Done about ${formatTime(wash.finishesAt)}` };
    case 'FINISHED':
      return { isDone: true, title: 'Washer', instruction: `Finished ${formatTime(wash.finishedAt)}` };
    case 'TOO_LATE':
      return { isDone: false, title: 'Tomorrow', instruction: `Set by ${formatTime(wash.lastSetAt)}` };
  }
}

function toDryStep({ wash, dry }: AppliancePlan['washThenDry']): Step {
  const isNoDelay = dry.dialHours === 0;
  const moveInstruction = isNoDelay ? 'Move to dryer' : 'Move, set dryer to';
  const loadInstruction = isNoDelay ? 'No delay needed' : 'Set dryer to';

  switch (wash.status) {
    case 'TO_SET':
    case 'RUNNING':
      return { isDone: false, title: `At ${formatTime(dry.setAt)}`, instruction: moveInstruction, dial: dry };
    case 'FINISHED':
      return { isDone: false, title: 'Now', instruction: moveInstruction, dial: dry };
    case 'TOO_LATE':
      return { isDone: false, title: 'Load to dry?', instruction: loadInstruction, dial: dry };
  }
}

export function renderAppliancePanel(now: Date, plan: AppliancePlan | null): Buffer {
  const { ctx, toPng } = createPanelCanvas(WIDTH, HEIGHT);

  ctx.translate(0, HEIGHT);
  ctx.rotate(-Math.PI / 2);

  drawText(ctx, `Updated ${formatTime(now)}`, MARGIN, 772, '16px "DejaVu Sans"');

  if (plan === null) {
    drawText(ctx, 'No cheap times', MARGIN, 36, '24px "DejaVu Sans Bold"');

    return toPng();
  }

  const { cheapWindow, wash, washThenDry } = plan;

  drawText(ctx, 'Cheapest', MARGIN, 36, '24px "DejaVu Sans Bold"');
  drawText(ctx, `${formatTime(cheapWindow.start)} - ${formatTime(cheapWindow.end)}`, MARGIN, 70, '30px "DejaVu Sans Bold"');

  drawSectionHeading(ctx, 88, 'Wash');
  drawStep(ctx, 150, { isDone: false, title: 'Now', instruction: 'Set washer to', dial: wash });

  drawSectionHeading(ctx, 312, 'Wash then dry');
  drawStep(ctx, 374, toWashBeforeDryStep(washThenDry.wash));
  drawStep(ctx, 552, toDryStep(washThenDry));

  return toPng();
}
