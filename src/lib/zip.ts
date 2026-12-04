/** Minimaler ZIP-Writer (eine Datei, Methode \"stored\", ohne Kompression). */
let table: Uint32Array | null = null;
function crc32(data: Uint8Array) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function zipStore(name: string, blob: Blob): Promise<Blob> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const fname = new TextEncoder().encode(name);
  const crc = crc32(data);
  const size = data.length;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
  local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
  local.setUint32(14, crc, true); local.setUint32(18, size, true); local.setUint32(22, size, true);
  local.setUint16(26, fname.length, true); local.setUint16(28, 0, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true);
  central.setUint16(8, 0x0800, true); central.setUint16(10, 0, true); central.setUint16(12, time, true);
  central.setUint16(14, date, true); central.setUint32(16, crc, true); central.setUint32(20, size, true);
  central.setUint32(24, size, true); central.setUint16(28, fname.length, true);
  central.setUint32(42, 0, true);
  const cdOffset = 30 + fname.length + size;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, 46 + fname.length, true); end.setUint32(16, cdOffset, true);
  return new Blob([local, fname, data, central, fname, end], { type: 'application/zip' });
}

export { crc32 };
