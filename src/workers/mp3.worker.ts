import { Mp3Encoder } from '@breezystack/lamejs';
import { floatToInt16 } from '../audio/wav';

self.onmessage = (e: MessageEvent<{ left: Float32Array; right: Float32Array; sampleRate: number; kbps: number }>) => {
  const { left, right, sampleRate, kbps } = e.data;
  const enc = new Mp3Encoder(2, sampleRate, kbps);
  const L = floatToInt16(left), R = floatToInt16(right);
  const chunks: Uint8Array[] = [];
  const block = 1152 * 20;
  for (let i = 0; i < L.length; i += block) {
    const out = enc.encodeBuffer(L.subarray(i, i + block), R.subarray(i, i + block));
    if (out.length) chunks.push(new Uint8Array(out));
    if ((i / block) % 20 === 0) (self as unknown as Worker).postMessage({ progress: i / L.length });
  }
  const end = enc.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  const blob = new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
  (self as unknown as Worker).postMessage({ blob });
};
