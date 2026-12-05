import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco from 'draco3dgltf';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const web = join(root, 'web');
const partBytes = 128 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
await mkdir(web, { recursive: true });

const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({
  'draco3d.encoder': await draco.createEncoderModule()
});
const models = {};
const outputs = new Set(['models.json']);
for (const id of ['pmk-long', 'pmk-short', 'hood-long']) {
  const originalFile = join(root, 'models', id + '.glb');
  const original = await readFile(originalFile);
  const doc = await io.read(originalFile);
  // No simplification. EdgeBreaker may discard a zero-area triangle.
  doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
    method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
    encodeSpeed: 0, decodeSpeed: 5, quantizationVolume: 'mesh',
    quantizationBits: { POSITION: 14, NORMAL: 9, TEX_COORD: 14, COLOR: 8, GENERIC: 16 }
  });
  const encoded = await io.writeBinary(doc);
  const parts = [];
  for (let offset = 0; offset < encoded.length; offset += partBytes) {
    const bytes = encoded.subarray(offset, offset + partBytes);
    const sha256 = hash(bytes);
    const name = id + '-' + parts.length + '-' + sha256.slice(0, 12) + '.bin';
    await writeFile(join(web, name), bytes);
    outputs.add(name);
    parts.push({ file: './web/' + name, bytes: bytes.length, sha256 });
  }
  models[id] = {
    bytes: encoded.length, sha256: hash(encoded), parts,
    original: { bytes: original.length, sha256: hash(original) }
  };
}
await writeFile(join(web, 'models.json'), JSON.stringify(models, null, 2) + '\n');

// The first HTML response includes its own layout and garment preview. Only the
// interactive application and renderer are prefetched; sheet recognition waits for an upload.
const bundle = await build({
  absWorkingDir: root, entryPoints: { studio: 'app.js' }, outdir: web,
  entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]',
  bundle: true, splitting: true, minify: true, metafile: true,
  format: 'esm', target: 'es2022', legalComments: 'inline'
});
const files = bundle.metafile.outputs;
const fileFor = source => Object.keys(files).find(key => files[key].entryPoint === source);
const entry = fileFor('app.js'), viewer = fileFor('viewer.js');
if (!entry || !viewer) throw new Error('Missing studio or viewer entry.');
const preloads = new Set();
function preload(key) {
  if (preloads.has(key)) return;
  preloads.add(key);
  for (const dependency of files[key].imports) {
    if (dependency.kind === 'import-statement' && !dependency.external) preload(dependency.path);
  }
}
preload(entry);
preload(viewer);
for (const file of Object.keys(files)) outputs.add(file.split('/').pop());

const htmlPath = join(root, 'index.html');
let html = await readFile(htmlPath, 'utf8');
const bootMarker = /<!-- build:boot -->[\s\S]*?<!-- end:boot -->/;
if (!bootMarker.test(html)) throw new Error('Missing boot marker in index.html.');
const links = [...preloads].map(file => '<link rel="modulepreload" href="./' + file + '">');
links.push('<link rel="preload" as="image" href="./artwork/pastel-friends.webp">');
for (const file of ['draco_wasm_wrapper.js','draco_decoder.wasm']) {
  links.push('<link rel="preload" as="fetch" crossorigin href="./vendor/draco/' + file + '">');
}
const css = await readFile(join(root,'style.css'),'utf8');
html = html.replace(bootMarker, () => ['<!-- build:boot -->',...links,'<style>'+css.trim()+'</style>','<!-- end:boot -->'].join('\n'));
const poster = await readFile(join(root,'thumbs/pmk-long-print-front.webp'));
const posterRef = /(<img id="firstLook" src=")[^"]+"/;
const entryRef = /(<script type="module" src=")\.\/web\/studio[^"]*"/;
if (!posterRef.test(html) || !entryRef.test(html)) throw new Error('Missing initial poster or module.');
html = html.replace(posterRef, (_,start) => start + 'data:image/webp;base64,' + poster.toString('base64') + '"');
html = html.replace(entryRef, (_,start) => start + './' + entry + '"');
await writeFile(htmlPath, html);
for (const old of await readdir(web)) {
  const generated = /^(?:(?:pmk-long|pmk-short|hood-long)-\d+-[0-9a-f]{12}\.bin|[\w-]+-[A-Z0-9]{8}\.js|studio\.js)$/;
  if (generated.test(old) && !outputs.has(old)) await unlink(join(web, old));
}
console.log(Object.fromEntries(Object.entries(models).map(([id, data]) => [id, data.bytes])));
