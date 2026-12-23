import { createCanvas, loadImage } from '@napi-rs/canvas';
import { askYesOrNo, cropImage } from './detection';

const mockCreate = jest.fn();

jest.mock('../../config', () => ({ __esModule: true, default: { voice: { claude: { api_key: 'key' } } } }));
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } }))
}));

describe('cropImage', () => {
  it('keeps only the given area', async () => {
    const canvas = createCanvas(100, 50);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 50);
    ctx.fillStyle = 'blue';
    ctx.fillRect(20, 10, 40, 20);

    const cropped = await loadImage(await cropImage(canvas.toBuffer('image/png'), { left: 0.2, top: 0.2, width: 0.4, height: 0.4 }));
    const result = createCanvas(cropped.width, cropped.height).getContext('2d');

    result.drawImage(cropped, 0, 0);

    expect([cropped.width, cropped.height]).toEqual([40, 20]);

    for (const [x, y] of [[1, 1], [38, 18]]) {
      const [red, , blue] = result.getImageData(x, y, 1, 1).data;

      expect(red).toBeLessThan(50);
      expect(blue).toBeGreaterThan(200);
    }
  });
});

describe('askYesOrNo', () => {
  it.each([['YES', true], ['No.', false]])('understands "%s"', async (text, expected) => {
    mockCreate.mockResolvedValue({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

    await expect(askYesOrNo(Buffer.from('image'), 'Is it?')).resolves.toBe(expected);
  });

  it.each(['', 'Not sure'])('throws on "%s"', async (text) => {
    mockCreate.mockResolvedValue({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

    await expect(askYesOrNo(Buffer.from('image'), 'Is it?')).rejects.toThrow('Expected YES or NO');
  });
});
