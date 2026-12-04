const CHUNK_SIZE = 128 * 1024;
const WORKERS = 5;
const REQUEST_TIMEOUT = 45000;
const verifiedModels = new Map();

async function wholeFile(address, signal) {
  const response = await fetch(address, { signal });
  if (!response.ok) throw new Error('模型文件读取失败（' + response.status + '）。');
  return response.arrayBuffer();
}

class UnsupportedRange extends Error {}

async function part(address, start, end, total, signal) {
  // An independent URL lets the browser cache and retry this part on its own.
  const url = new URL(address);
  url.searchParams.set('part', start + '-' + end);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw signal.reason;
    const request = new AbortController();
    const cancel = () => request.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, REQUEST_TIMEOUT);
    try {
      const response = await fetch(url, {
        signal: request.signal, headers: { Range: 'bytes=' + start + '-' + end }
      });
      if (response.status === 200 && start === 0) {
        // Some ordinary static servers always return the whole original file.
        clearTimeout(timer);
        return { whole: await response.arrayBuffer() };
      }
      if (response.status !== 206) {
        if (response.status >= 500 || response.status === 429) throw new Error('请稍后重试。');
        throw new UnsupportedRange();
      }
      const expected = 'bytes ' + start + '-' + end + '/' + total;
      if (response.headers.get('Content-Range') !== expected) throw new UnsupportedRange();
      const data = new Uint8Array(await response.arrayBuffer());
      if (data.byteLength !== end - start + 1) throw new Error('模型数据未传完。');
      return { data };
    } catch (error) {
      if (signal.aborted || error instanceof UnsupportedRange || attempt === 2) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      request.abort();
    }
  }
}

export async function downloadModel(address, signal, options) {
  if (!options?.sha256 || address.origin !== location.origin || !/^https?:$/.test(address.protocol) || !globalThis.crypto?.subtle) {
    return wholeFile(address, signal);
  }
  const { bytes: total, sha256, onProgress } = options;
  if (verifiedModels.has(sha256)) return verifiedModels.get(sha256);
  const batch = new AbortController();
  const cancel = () => batch.abort();
  if (signal.aborted) throw signal.reason;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const firstEnd = Math.min(16384, total) - 1;
    const first = await part(address, 0, firstEnd, total, batch.signal);
    if (first.whole) return first.whole;
    const bytes = new Uint8Array(total);
    bytes.set(first.data);
    let received = first.data.byteLength;
    let next = received;
    onProgress?.(received, total);
    async function worker() {
      while (next < total && !batch.signal.aborted) {
        const start = next;
        const end = Math.min(start + CHUNK_SIZE, total) - 1;
        next = end + 1;
        const chunk = await part(address, start, end, total, batch.signal);
        bytes.set(chunk.data, start);
        received += chunk.data.byteLength;
        onProgress?.(received, total);
      }
    }
    await Promise.all(Array.from({ length: WORKERS }, worker));
    if (signal.aborted) throw signal.reason;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== sha256) throw new UnsupportedRange();
    if (verifiedModels.size >= 3) verifiedModels.delete(verifiedModels.keys().next().value);
    verifiedModels.set(sha256, bytes.buffer);
    return bytes.buffer;
  } catch (error) {
    cancel();
    if (signal.aborted) throw error;
    // This also handles a model replaced between requests or an older host.
    return wholeFile(address, signal);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
