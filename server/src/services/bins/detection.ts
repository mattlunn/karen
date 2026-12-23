import Anthropic from '@anthropic-ai/sdk';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import config from '../../config';

const TIMEOUT_MS = 30_000;

let client: Anthropic | undefined;

// Fractions of the image's width and height.
export interface CropArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

export async function cropImage(image: Buffer, area: CropArea): Promise<Buffer> {
  const source = await loadImage(image);
  const width = Math.round(source.width * area.width);
  const height = Math.round(source.height * area.height);
  const canvas = createCanvas(width, height);

  canvas.getContext('2d').drawImage(source, source.width * area.left, source.height * area.top, width, height, 0, 0, width, height);

  return canvas.toBuffer('image/jpeg');
}

export async function askYesOrNo(image: Buffer, question: string): Promise<boolean> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, timeout: TIMEOUT_MS });

  const response = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 2000,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image.toString('base64') } },
        { type: 'text', text: `${question} Reply with only YES or NO.` }
      ]
    }]
  });

  const answer = response.content
    .map((block) => block.type === 'text' ? block.text : '')
    .join('')
    .trim();

  const [, yesOrNo] = /^(yes|no)\b/i.exec(answer) ?? [];

  if (!yesOrNo) {
    throw new Error(`Expected YES or NO about the image, but got "${answer}" (${response.stop_reason})`);
  }

  return yesOrNo.toLowerCase() === 'yes';
}
