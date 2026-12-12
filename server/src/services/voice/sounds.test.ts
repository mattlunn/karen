import { SOUND_NAMES, soundWav } from './sounds';

describe('soundWav', () => {
  it.each(SOUND_NAMES)('%s is a 22.05 kHz, 16-bit, mono WAV', (name) => {
    const wav = soundWav(name);

    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(22050);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
    expect(wav.length).toBeGreaterThan(22050);
  });
});
