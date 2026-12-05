const minCm = 0.5;
const maxCm = 300;

export function validCm(value) {
  return Number.isFinite(value) && value >= minCm && value <= maxCm;
}

function dimensions(width, height) {
  const pair = [Number(width), Number(height)];
  return pair.every(validCm) ? pair : null;
}

export async function readRepeatCm(file) {
  // A stated fabric repeat survives image resampling. Ordinary screen/print DPI is ambiguous.
  const suffix = file.name?.match(/(?:^|[ _])([\d.]+)\s*[x×]\s*([\d.]+)\s*cm\.(?:png|jpe?g|webp)$/i);
  const named = suffix && dimensions(suffix[1], suffix[2]);
  if (named) return named;
  const bytes = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const header = [137,80,78,71,13,10,26,10];
  if (!header.every((n, i) => bytes[i] === n)) return null;
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  for (let i = 8; i + 12 <= bytes.length;) {
    const size = view.getUint32(i);
    const type = decoder.decode(bytes.subarray(i + 4, i + 8));
    if (type === 'IDAT' || i + 12 + size > bytes.length) break;
    if (type === 'tEXt') {
      const text = decoder.decode(bytes.subarray(i + 8, i + 8 + size));
      const match = text.match(/^FabricRepeatCm\x00([\d.]+)x([\d.]+)$/);
      if (match) return dimensions(match[1], match[2]);
    }
    i += 12 + size;
  }
  return null;
}

export function estimateRepeat(pixelWidth, pixelHeight) {
  const ratio = pixelHeight / pixelWidth;
  const width = Math.max(minCm, Math.min(maxCm, Math.max(minCm / ratio, Math.min(40, maxCm / ratio))));
  return [width, Math.max(minCm, Math.min(maxCm, width * ratio))];
}
