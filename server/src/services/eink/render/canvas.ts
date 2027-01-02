import path from 'path';
import { createCanvas, GlobalFonts, SKRSContext2D } from '@napi-rs/canvas';

let fontsRegistered = false;

// Registered once per process - GlobalFonts is a process-wide table.
function ensureFontsRegistered() {
  if (fontsRegistered) {
    return;
  }

  const fontsDir = path.join(__dirname, '../assets/fonts');

  GlobalFonts.registerFromPath(path.join(fontsDir, 'DejaVuSans.ttf'), 'DejaVu Sans');
  GlobalFonts.registerFromPath(path.join(fontsDir, 'DejaVuSans-Bold.ttf'), 'DejaVu Sans Bold');
  fontsRegistered = true;
}

export function createPanelCanvas(width: number, height: number): { ctx: SKRSContext2D; toPng: () => Buffer } {
  ensureFontsRegistered();

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'black';

  return { ctx, toPng: () => canvas.toBuffer('image/png') };
}
