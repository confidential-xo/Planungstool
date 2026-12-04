// Erzeugt MP3-Testversionen eines synthetischen Songs (benötigt ffmpeg).
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { synthSong } from '../tests/synth';
import { encodeWavNode } from './wavnode';

const dir = new URL('./fixtures/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const sr = 44100;
const variants = [
  { name: 'Song Version 1', opts: { sr, bpm: 120 } },
  { name: 'Song Version 2', opts: { sr, bpm: 120, introBars: 6, seed: 3, gain: 0.18, variant: 1 } },
  { name: 'Song Version 3', opts: { sr, bpm: 124, seed: 9, gain: 0.3 } },
];
for (const v of variants) {
  const s = synthSong(v.opts);
  const wav = `${dir}${v.name}.wav`;
  writeFileSync(wav, encodeWavNode(s.x, sr));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-ac', '2', '-b:a', '192k', `${dir}${v.name}.mp3`]);
  console.log('erzeugt', v.name, s.duration.toFixed(1), 's');
}
