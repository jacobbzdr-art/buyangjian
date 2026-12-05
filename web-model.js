import models from './web/models.json' with { type: 'json' };

const memory = new Map();
const maxParallel = 4;
const asURL = part => new URL(part.file, document.baseURI).href;
let cachePromise;

function publicModelCache() {
  if (!cachePromise) {
    cachePromise = (async () => {
      if (!globalThis.caches) return null;
      const scope = new URL('.', document.baseURI).pathname;
      const cache = await caches.open('buyangjian-public-parts:' + scope);
      const allowed = new Set(Object.values(models).flatMap(model => model.parts.map(asURL)));
      // Only this application's generated public geometry enters this cache.
      cache.keys().then(keys => Promise.all(keys.filter(key => !allowed.has(key.url))
        .map(key => cache.delete(key)))).catch(() => {});
      return cache;
    })().catch(() => null);
  }
  return cachePromise;
}

async function matches(bytes, part) {
  if (bytes.byteLength !== part.bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') === part.sha256;
}

class PreviewMissing extends Error {}

async function readPart(part, cache, signal, onActivity) {
  const url = asURL(part);
  if (cache) {
    try {
      const saved = await cache.match(url);
      if (saved) {
        const bytes = await saved.arrayBuffer();
        if (await matches(bytes, part)) return new Uint8Array(bytes);
        await cache.delete(url);
      }
    } catch { /* Storage can be disabled independently of the network. */ }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw signal.reason;
    const request = new AbortController();
    const cancel = () => request.abort();
    signal.addEventListener('abort', cancel, { once: true });
    let timer;
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(cancel, 12000);
    }
    try {
      resetTimeout();
      const response = await fetch(url, { signal: request.signal, cache: attempt ? 'reload' : 'default' });
      if (response.status === 404 || response.status === 410) throw new PreviewMissing();
      if (!response.ok) throw new Error('模型下载暂时中断。');
      let bytes;
      if (response.body) {
        const reader = response.body.getReader();
        bytes = new Uint8Array(part.bytes);
        let offset = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          onActivity();
          resetTimeout();
          bytes.set(value, offset);
          offset += value.length;
        }
        if (offset !== part.bytes) throw new Error('模型数据未传完。');
      } else {
        bytes = new Uint8Array(await response.arrayBuffer());
      }
      if (!await matches(bytes, part)) throw new Error('模型数据需要重新读取。');
      if (cache) void cache.put(url, new Response(bytes)).catch(() => {});
      return bytes;
    } catch (error) {
      if (signal.aborted || error instanceof PreviewMissing || attempt === 2) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      request.abort();
    }
  }
}

export function hasWebModel(id) {
  return Boolean(models[id] && globalThis.crypto?.subtle && globalThis.WebAssembly && globalThis.Worker);
}

export async function loadWebModel(id, signal, onProgress, onActivity) {
  const model = models[id];
  if (memory.has(model.sha256)) return memory.get(model.sha256);
  const cache = await publicModelCache();
  if (signal.aborted) throw signal.reason;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const pieces = new Array(model.parts.length);
  let next = 0, received = 0;
  async function worker() {
    while (next < model.parts.length && !controller.signal.aborted) {
      const index = next++;
      const bytes = await readPart(model.parts[index], cache, controller.signal, onActivity);
      pieces[index] = bytes;
      received += bytes.length;
      if (!controller.signal.aborted) onProgress?.(received, model.bytes);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(maxParallel, pieces.length) }, worker));
    if (signal.aborted) throw signal.reason;
    const result = new Uint8Array(model.bytes);
    let offset = 0;
    for (const piece of pieces) {
      result.set(piece, offset);
      offset += piece.length;
    }
    memory.set(model.sha256, result.buffer);
    return result.buffer;
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
  }
}
