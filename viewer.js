import * as THREE from './vendor/build/three.module.js';
import { GLTFLoader } from './vendor/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from './vendor/examples/jsm/controls/OrbitControls.js';
import { downloadModel } from './model-download.js';
import { DRACOLoader } from './vendor/examples/jsm/loaders/DRACOLoader.js';
import { hasWebModel, loadWebModel } from './web-model.js';

const PRINT_MATERIAL = /^PRINT(?:$|[._\s-])/i;
const STUDIO = 0xf7f7f4;
const WHITE = new THREE.Color(0xffffff);
const KEY_OFFSET = new THREE.Vector3(-1.1, 1.45, 1.5);
const KEY_RADIUS = KEY_OFFSET.length();
const KEY_POWER = 2.25;
const DEG = Math.PI / 180;
const DEFAULT_LIGHT = Object.freeze({
  azimuth: Math.atan2(KEY_OFFSET.x, KEY_OFFSET.z) / DEG,
  elevation: Math.asin(KEY_OFFSET.y / KEY_RADIUS) / DEG,
  brightness: 100
});


function checkedRepeat(width, height) {
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) {
    throw new RangeError('花回的宽和高都需要大于 0 厘米。');
  }
  return [width, height];
}

function collectModel(root, innerPanels = []) {
  const geometry = new Set();
  const materials = new Set();
  const textures = new Set();
  const printable = new Map();
  const trouserMaterials = new Map();
  const innerMaterials = new Map();
  let missingUV = false;

  root.traverse(node => {
    if (!node.isMesh) return;
    geometry.add(node.geometry);
    node.castShadow = true;
    node.receiveShadow = true;
    // Style3D exports share PRINT across panels. Each separately editable
    // garment needs its own copy, including mirrored panels and narrow trim.
    const trousers = /^(前裤片|后裤片|脚口)/.test(node.name);
    const inner = innerPanels.includes(Number(node.name.match(/\d+$/)?.[0]));
    if (trousers || inner) {
      const copies = inner ? innerMaterials : trouserMaterials;
      const split = material => {
        if (!PRINT_MATERIAL.test(material.name)) return material;
        if (!copies.has(material)) copies.set(material, material.clone());
        return copies.get(material);
      };
      node.material = Array.isArray(node.material) ? node.material.map(split) : split(node.material);
    }
    for (const material of [].concat(node.material)) {
      materials.add(material);
      for (const slot of Object.values(material)) {
        if (slot?.isTexture) textures.add(slot);
      }
      if (!PRINT_MATERIAL.test(material.name)) continue;
      if (!node.geometry.getAttribute('uv')) missingUV = true;
      if (!printable.has(material)) {
        printable.set(material, { trousers, inner, map: material.map, color: material.color.clone() });
      }
    }
  });

  return {
    root, geometry, materials, textures, printable, missingUV,
    separates: trouserMaterials.size > 0, hasInner: innerMaterials.size > 0
  };
}

function releaseModel(model) {
  if (!model) return;
  model.root.removeFromParent();
  model.geometry.forEach(geometry => geometry.dispose());
  model.materials.forEach(material => material.dispose());
  const images = new Set();
  model.textures.forEach(texture => {
    images.add(texture.source?.data);
    texture.dispose();
  });
  images.forEach(image => image?.close?.());
}

// A browser may silently stall a worker, a decoder fetch, or even its Cache Storage API.
// Use a job-local decoder so abandoning an old garment cannot terminate the next garment.
async function loadPackedScene(id, base, signal, onProgress) {
  if (signal.aborted) throw signal.reason;
  const controller = new AbortController();
  const draco = new DRACOLoader().setDecoderPath(new URL('./vendor/draco/', document.baseURI).href).setWorkerLimit(2);
  let timer;
  function activity() {
    if (controller.signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 20000);
  }
  const cancel = () => controller.abort();
  const stopped = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true});
  });
  signal.addEventListener('abort', cancel, {once:true});
  activity();
  const decode = async () => {
    const packed = await loadWebModel(id, controller.signal, onProgress, activity);
    if (controller.signal.aborted) throw controller.signal.reason;
    activity();
    const gltf = await new GLTFLoader().setDRACOLoader(draco).parseAsync(packed, base);
    if (controller.signal.aborted) {
      releaseModel(collectModel(gltf.scene));
      throw controller.signal.reason;
    }
    return gltf;
  };
  try {
    return await Promise.race([decode(), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    controller.abort();
    draco.dispose();
  }
}

async function decodePattern(source) {
  if (source instanceof Blob || source instanceof URL || typeof source === 'string') {
    const blob = source instanceof Blob ? URL.createObjectURL(source) : null;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    try {
      image.src = blob ?? String(source);
      await image.decode();
      return image;
    } finally {
      if (blob) URL.revokeObjectURL(blob);
    }
  }
  if (source instanceof HTMLImageElement) await source.decode();
  return source;
}

function makeTexture(image, renderer) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!(width > 0 && height > 0)) throw new Error('花型图片没有可用的像素。');

  const max = Math.min(renderer.capabilities.maxTextureSize, 4096);
  const scale = Math.min(1, max / Math.max(width, height));
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.round(width * scale));
  tile.height = Math.max(1, Math.round(height * scale));
  const context = tile.getContext('2d', { alpha: false });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, tile.width, tile.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, tile.width, tile.height);

  const texture = new THREE.CanvasTexture(tile);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false; // Match glTF's top-left texture convention.
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

export class RobeViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(STUDIO);
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance'
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
    this.camera.position.set(0, 0.7, 3);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0.7, 0);
    this.controls.enableDamping = false;
    this.controls.minZoom = 0.6;
    this.controls.maxZoom = 7;
    this.controls.minPolarAngle = Math.PI * 0.05;
    this.controls.maxPolarAngle = Math.PI * 0.95;
    this.controls.update();

    this.scene.add(new THREE.HemisphereLight(0xfffcf6, 0xd6dcef, 1.35));
    this.lighting = { ...DEFAULT_LIGHT };
    this.key = this.addLight(0xfff8ec, KEY_POWER);
    this.fill = this.addLight(0xf2f5ff, 0.86);
    this.back = this.addLight(0xffffff, 1.8);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.00012;

    this.model = null;
    this.fabrics = [];
    this.repeat = [40, 21.3];
    this.repeatVersion = 0;
    this.modelVersion = 0;
    this.patternVersion = 0;
    this.center = new THREE.Vector3(0, 0.7, 0);
    this.size = new THREE.Vector3(0.65, 1.3, 0.45);
    this.view = 'front';
    this.frame = 0;
    this.disposed = false;
    this.setStatus('empty', '请选择成衣款式。');
    this.onChange = () => this.requestRender();
    this.onControlsEnd = () => {
      const direction = this.camera.position.clone().sub(this.controls.target).normalize();
      const name = direction.z > 0.9998 ? 'front' : direction.z < -0.9998 ? 'back' : 'orbit';
      if (name !== this.view) this.announceView(name);
    };
    this.controls.addEventListener('change', this.onChange);
    this.controls.addEventListener('end', this.onControlsEnd);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.onWindowResize = () => this.resize();
    window.addEventListener('resize', this.onWindowResize);
    this.resize();
  }

  setStatus(state, message) {
    this.status = { state, message };
    this.canvas.dataset.viewerState = state;
    this.canvas.dispatchEvent(new CustomEvent('robe-status', { detail: this.status, bubbles: true }));
  }

  announceView(view) {
    this.view = view;
    this.canvas.dispatchEvent(new CustomEvent('robe-view', { detail: { view }, bubbles: true }));
  }

  addLight(color, power) {
    const light = new THREE.DirectionalLight(color, power);
    this.scene.add(light, light.target);
    return light;
  }

  setKeyLight(settings) {
    const light = this.lighting;
    for (const [name, min, max] of [['azimuth', -180, 180], ['elevation', 5, 85], ['brightness', 0, 200]]) {
      if (Number.isFinite(settings[name])) light[name] = THREE.MathUtils.clamp(settings[name], min, max);
    }
    this.positionKeyLight();
    this.requestRender();
  }

  resetKeyLight() {
    this.setKeyLight(DEFAULT_LIGHT);
  }

  positionKeyLight() {
    const { azimuth, elevation, brightness } = this.lighting;
    const radius = KEY_RADIUS * Math.max(this.size.length(), 0.1);
    const horizontal = Math.cos(elevation * DEG) * radius;
    this.key.position.set(
      horizontal * Math.sin(azimuth * DEG),
      radius * Math.sin(elevation * DEG),
      horizontal * Math.cos(azimuth * DEG)
    ).add(this.center);
    this.key.target.position.copy(this.center);
    this.key.intensity = KEY_POWER * brightness / 100;
  }

  placeLights() {
    this.positionKeyLight();
    const scale = Math.max(this.size.length(), 0.1);
    for (const [light, x, y, z] of [
      [this.fill, 1.5, 0.35, 0.85], [this.back, 0.75, 1.1, -1.45]
    ]) {
      light.position.copy(this.center).addScaledVector(new THREE.Vector3(x, y, z), scale);
      light.target.position.copy(this.center);
    }
    const shadow = this.key.shadow;
    Object.assign(shadow.camera, {
      left: -scale * 0.62, right: scale * 0.62, top: scale * 0.62, bottom: -scale * 0.62,
      near: scale * 0.05, far: scale * 4.8
    });
    shadow.normalBias = scale * 0.00065;
    shadow.camera.updateProjectionMatrix();
  }

  async loadModel(url, downloadOptions) {
    if (this.disposed) throw new Error('预览器已关闭。');
    const version = ++this.modelVersion;
    this.controller?.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.setStatus('loading', '正在加载成衣模型…');
    let pending;
    try {
      const address = new URL(url, document.baseURI);
      const base = ['blob:', 'data:'].includes(address.protocol) ? document.baseURI : new URL('.', address).href;
      let gltf;
      if (hasWebModel(downloadOptions?.id)) {
        try {
          gltf = await loadPackedScene(downloadOptions.id, base, signal, downloadOptions.onProgress);
        } catch {
          if (signal.aborted) return false;
          // A CDN, storage policy or WASM worker can fail independently of the ordinary GLB.
          downloadOptions.onProgress?.(0, downloadOptions.bytes);
        }
      }
      if (!gltf) {
        const binary = await downloadModel(address, signal, downloadOptions);
        if (version !== this.modelVersion) return false;
        gltf = await new GLTFLoader().parseAsync(binary, base);
      }
      pending = collectModel(gltf.scene, downloadOptions?.innerPanels);
      if (version !== this.modelVersion) {
        releaseModel(pending);
        return false;
      }
      if (!pending.printable.size || pending.missingUV) throw new Error('模型缺少可印花的材质或纸样 UV。');
      const bounds = new THREE.Box3().setFromObject(pending.root, true);
      if (bounds.isEmpty() || !(bounds.max.y > bounds.min.y)) throw new Error('模型里没有可显示的衣片。');

      releaseModel(this.model);
      this.model = pending;
      pending = null;
      this.scene.add(this.model.root);
      bounds.getCenter(this.center);
      bounds.getSize(this.size);
      this.placeLights();
      this.applyPattern();
      this.resetView();
      this.setStatus('ready', '模型已就绪。');
      return true;
    } catch (error) {
      releaseModel(pending);
      if (version !== this.modelVersion) return false;
      this.setStatus('error', error.message || '成衣模型加载失败。');
      throw error;
    }
  }

  async setPattern(source, widthCm = this.repeat[0], heightCm = this.repeat[1]) {
    if (this.disposed) throw new Error('预览器已关闭。');
    const dimensions = checkedRepeat(widthCm, heightCm);
    const version = ++this.patternVersion;
    const repeatVersion = this.repeatVersion;
    let image;
    try {
      image = source == null ? null : await decodePattern(source);
    } catch (error) {
      if (version !== this.patternVersion) return false;
      throw error;
    }
    if (version !== this.patternVersion) return false;
    const repeat = repeatVersion === this.repeatVersion ? dimensions : this.repeat;
    this.setFabrics({ image, repeat });
    return true;
  }

  get hasSeparates() {
    return Boolean(this.model?.separates);
  }

  get hasInner() {
    return Boolean(this.model?.hasInner);
  }

  // Accept already decoded artwork from the fabric controls. Separate texture
  // instances keep the physical repeat independent, even for the same source.
  setFabrics(top, bottom = null, inner = null) {
    if (this.disposed) throw new Error('预览器已关闭。');
    ++this.patternVersion;
    const layers = bottom ? [top, bottom] : [top];
    if (bottom && inner) layers.push(inner);
    const next = [];
    const created = [];
    try {
      for (const { image, repeat, color, density } of layers) {
        const previous = this.fabrics[next.length];
        const dims = checkedRepeat(...repeat);
        let texture = null;
        if (image) {
          if (previous?.image === image && previous.density === density) {
            texture = previous.texture;
          } else {
            texture = makeTexture(image, this.renderer);
            created.push(texture);
          }
        }
        next.push({ image, texture, repeat: dims, color, density });
      }
    } catch (error) {
      created.forEach(texture => texture.dispose());
      throw error;
    }
    this.fabrics.forEach((layer, i) => {
      if (layer.texture !== next[i]?.texture) layer.texture?.dispose();
    });
    this.fabrics = next;
    this.repeat = next[0].repeat;
    this.updateRepeat();
    this.applyPattern();
  }

  setRepeat(widthCm, heightCm) {
    this.repeat = checkedRepeat(widthCm, heightCm);
    ++this.repeatVersion;
    for (const layer of this.fabrics) layer.repeat = this.repeat;
    this.updateRepeat();
    this.requestRender();
  }

  updateRepeat() {
    // One UV unit is a metre on the flat paper pattern.
    for (const {texture, repeat} of this.fabrics) {
      texture?.repeat.set(100 / repeat[0], 100 / repeat[1]);
    }
  }

  applyPattern() {
    const [top, bottom = top, inner = top] = this.fabrics;
    this.model?.printable.forEach((original, material) => {
      const layer = original.trousers ? bottom : original.inner ? inner : top;
      const map = layer?.texture ?? original.map;
      if (material.map !== map) {
        material.map = map;
        material.needsUpdate = true;
      }
      if (layer?.texture) material.color.copy(WHITE);
      else if (layer?.color) material.color.set(layer.color);
      else material.color.copy(original.color);
    });
    this.requestRender();
  }

  setView(side) {
    if (side !== 'front' && side !== 'back') throw new TypeError('视角应为 front 或 back。');
    const distance = Math.max(this.size.length(), 0.1) * 2.8;
    this.camera.zoom = 1;
    this.camera.near = Math.max(0.001, distance * 0.01);
    this.camera.far = Math.max(10, distance * 6);
    this.camera.up.set(0, 1, 0);
    this.controls.target.copy(this.center);
    this.camera.position.copy(this.center);
    this.camera.position.z += side === 'front' ? distance : -distance;
    this.controls.update();
    this.resize();
    this.announceView(side);
    this.requestRender();
  }

  resetView() { this.setView('front'); }

  resize() {
    if (this.disposed) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.renderer.setSize(w, h, false);
    }
    const aspect = w / h;
    const fullHeight = Math.max(this.size.y, Math.max(this.size.x, this.size.z) / aspect) * 1.115;
    this.camera.top = fullHeight / 2;
    this.camera.bottom = -this.camera.top;
    this.camera.right = this.camera.top * aspect;
    this.camera.left = -this.camera.right;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
    });
  }

  png() {
    if (!this.model || this.disposed) throw new Error('请先加载成衣模型。');
    const before = this.scene.background;
    const priorRatio = this.renderer.getPixelRatio();
    const targetRatio = Math.max(priorRatio, Math.min(3, 1400 / Math.max(1, this.canvas.clientHeight),
      3200 / Math.max(1, this.canvas.clientWidth)));
    try {
      this.renderer.setPixelRatio(targetRatio);
      this.scene.background = WHITE;
      this.renderer.render(this.scene, this.camera);
      return this.canvas.toDataURL('image/png');
    } finally {
      this.scene.background = before;
      this.renderer.setPixelRatio(priorRatio);
      this.requestRender();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this.modelVersion;
    ++this.patternVersion;
    this.controller?.abort();
    this.observer.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    this.controls.removeEventListener('change', this.onChange);
    this.controls.removeEventListener('end', this.onControlsEnd);
    this.controls.dispose();
    cancelAnimationFrame(this.frame);
    releaseModel(this.model);
    this.model = null;
    this.fabrics.forEach(layer => layer.texture?.dispose());
    this.key.shadow.dispose();
    this.renderer.dispose();
  }
}
