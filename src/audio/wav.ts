/** Kodiert PCM als WAV (16 oder 24 bit). */
export function encodeWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24 = 16): Blob {
  const nCh = channels.length;
  const len = channels[0].length;
  const bps = bits / 8;
  const dataSize = len * nCh * bps;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nCh, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nCh * bps, true);
  v.setUint16(32, nCh * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      if (bits === 16) { v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
      else {
        const iv = Math.round(x < 0 ? x * 0x800000 : x * 0x7fffff);
        v.setUint8(o, iv & 0xff); v.setUint8(o + 1, (iv >> 8) & 0xff); v.setUint8(o + 2, (iv >> 16) & 0xff); o += 3;
      }
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function floatToInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const s = Math.max(-1, Math.min(1, x[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
