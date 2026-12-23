import type { SpeakerSound } from '../../models/capabilities';

export const SOUND_NAMES: readonly SpeakerSound[] = ['beeps', 'siren', 'doorbell', 'good-night'];

const SAMPLE_RATE = 22050;

// Each note's frequency can change over its duration, so phase is accumulated rather than computed from t.
function note(seconds: number, frequencyAt: (t: number) => number, volumeAt: (t: number) => number): number[] {
  const samples: number[] = [];
  let phase = 0;

  for (let i = 0; i < seconds * SAMPLE_RATE; i++) {
    const t = i / seconds / SAMPLE_RATE;

    phase += 2 * Math.PI * frequencyAt(t) / SAMPLE_RATE;
    samples.push(Math.sin(phase) * volumeAt(t));
  }

  return samples;
}

function silence(seconds: number): number[] {
  return new Array(Math.round(seconds * SAMPLE_RATE)).fill(0);
}

function chime(frequency: number, seconds: number, volume = 0.6): number[] {
  return note(seconds, () => frequency, (t) => volume * Math.exp(-4 * t));
}

function chord(frequencies: number[], seconds: number, volumePerNote: number): number[] {
  const notes = frequencies.map((frequency) => chime(frequency, seconds, volumePerNote));

  return notes[0].map((_, i) => notes.reduce((sum, samples) => sum + samples[i], 0));
}

function generate(name: SpeakerSound): number[] {
  switch (name) {
    case 'beeps':
      return Array.from({ length: 4 }, () => [...note(0.18, () => 1000, () => 0.5), ...silence(0.14)]).flat();
    case 'siren':
      return note(3.6, (t) => 600 + 700 * Math.abs(Math.sin(Math.PI * 3 * t)), () => 0.6);
    case 'doorbell':
      return [...chime(659.25, 0.6), ...chime(523.25, 1.2)];
    case 'good-night':
      return chord([261.63, 329.63, 392, 523.25], 3, 0.07);
  }
}

function toWav(samples: number[]): Buffer {
  const data = Buffer.alloc(samples.length * 2);

  samples.forEach((sample, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), i * 2));

  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);

  return Buffer.concat([header, data]);
}

export function soundWav(name: SpeakerSound): Buffer {
  return toWav(generate(name));
}

export function isSoundName(name: string): name is SpeakerSound {
  return (SOUND_NAMES as readonly string[]).includes(name);
}
