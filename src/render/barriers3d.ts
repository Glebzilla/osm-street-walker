import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl';
import { PLANAR_REF, fromPlanar, BARRIER_DEFAULT_HEIGHT, type BarrierData, type BarrierGate, type BarrierPiece, type BarrierStyle } from './barriers';

/**
 * 3D-заборы и стены (воксельно-блочный стиль, как герой и остановки):
 *  metal — столбы, перекладины и вертикальные прутья;
 *  wood — вертикальные доски с прожилинами и столбами;
 *  brick — сплошная стена с кирпичным узором (текстура);
 *  concrete — серые бетонные плиты с рёбрами-стойками;
 *  hedge — зелёная живая изгородь.
 * Ворота (gate) и калитки (wicket) — проём с открытыми створками.
 * Вся геометрия собирается в planar-метрах относительно PLANAR_REF и переводится в меркатор.
 */

const REF_MERC = MercatorCoordinate.fromLngLat(PLANAR_REF, 0);
const REF_UNIT = REF_MERC.meterInMercatorCoordinateUnits();

const POST_METAL = 0x39424f;
const RAIL_METAL = 0x4b5665;
const POST_WOOD = 0x6b4a2c;
const RAIL_WOOD = 0x8a6238;
const PLANK_COLORS = [0xb07a45, 0xa8723e, 0xbb8550, 0x9d6a3a];
const SLAB_COLORS = [0x98a1a8, 0x9099a1, 0xa1aab1, 0x8d969e];
const CONCRETE_POST = 0x7b838c;
const CONCRETE_CAP = 0xb4bdc4;
const BRICK_POST = 0x8f4a36;

function clampCount(n: number, max: number): number {
  return Math.max(1, Math.min(max, Math.floor(n)));
}

function makeBrickTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Раствор.
    ctx.fillStyle = '#cdc3b5';
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const cols = 4;
    const bh = size / rows;
    const bw = size / cols;
    const palette = ['#a94d35', '#b3573d', '#9c4530', '#b85f44', '#a04a33', '#ad5239'];
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (bw / 2);
      for (let c = -1; c <= cols; c++) {
        const x = c * bw + offset;
        const idx = ((r * 7 + c * 13) % palette.length + palette.length) % palette.length;
        ctx.fillStyle = palette[idx];
        ctx.fillRect(x + 2, r * bh + 2, bw - 4, bh - 4);
        // Лёгкая тень снизу и блик сверху для объёма.
        ctx.fillStyle = 'rgba(0,0,0,0.10)';
        ctx.fillRect(x + 2, r * bh + bh - 6, bw - 4, 4);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 2, r * bh + 2, bw - 4, 3);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Сборщик прямоугольных блоков (вокселей) в planar-метрах: x — восток, y — вверх, z — север. */
class BoxBatch {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  constructor(private readonly textured: boolean) {}

  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: number, yaw = 0, tile = 0.8): void {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const cr = ((color >> 16) & 255) / 255, cg = ((color >> 8) & 255) / 255, cb = (color & 255) / 255;
    type Face = { n: [number, number, number]; v: Array<[number, number, number]>; uv: Array<[number, number]> };
    const uX = sx / tile, uY = sy / tile, uZ = sz / tile;
    const faces: Face[] = [
      { n: [1, 0, 0], v: [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]], uv: [[0, 0], [0, uY], [uZ, uY], [uZ, 0]] },
      { n: [-1, 0, 0], v: [[-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz]], uv: [[0, 0], [0, uY], [uZ, uY], [uZ, 0]] },
      { n: [0, 0, 1], v: [[-hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz], [hx, -hy, hz]], uv: [[0, 0], [0, uY], [uX, uY], [uX, 0]] },
      { n: [0, 0, -1], v: [[hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, -hz]], uv: [[0, 0], [0, uY], [uX, uY], [uX, 0]] },
      { n: [0, 1, 0], v: [[-hx, hy, hz], [-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz]], uv: [[0, 0], [0, uZ], [uX, uZ], [uX, 0]] },
      { n: [0, -1, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz]], uv: [[0, 0], [0, uZ], [uX, uZ], [uX, 0]] },
    ];
    for (const f of faces) {
      const base = this.pos.length / 3;
      const nx = f.n[0] * c - f.n[2] * s;
      const nz = f.n[0] * s + f.n[2] * c;
      for (let k = 0; k < 4; k++) {
        const lx = f.v[k][0], ly = f.v[k][1], lz = f.v[k][2];
        this.pos.push(cx + lx * c - lz * s, cy + ly, cz + lx * s + lz * c);
        this.nrm.push(nx, f.n[1], nz);
        if (this.textured) this.uv.push(f.uv[k][0], f.uv[k][1]);
        else this.col.push(cr, cg, cb);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
}

interface PieceFrame {
  L: number;
  dx: number;
  dz: number;
  yaw: number;
  at: (s: number) => [number, number];
}

function pieceFrame(p: BarrierPiece): PieceFrame {
  const L = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
  const dx = (p.bx - p.ax) / L, dz = (p.bz - p.az) / L;
  return { L, dx, dz, yaw: Math.atan2(dz, dx), at: (s: number): [number, number] => [p.ax + dx * s, p.az + dz * s] };
}

export class Barriers3DLayer implements CustomLayerInterface {
  readonly id = 'barriers-3d';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map?: MapLibreMap;
  private camera = new THREE.Camera();
  private scene = new THREE.Scene();
  private root = new THREE.Group();
  private renderer?: THREE.WebGLRenderer;
  private signature = '';
  private brickTex?: THREE.Texture;
  private boxes = new BoxBatch(false);
  private bricks = new BoxBatch(true);
  private boxMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private brickMat?: THREE.MeshLambertMaterial;

  constructor() {
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xe4e9f2, 2.0));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(0.6, 1, 0.9);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 1.0);
    fill.position.set(-0.5, 0.5, -1);
    this.scene.add(fill);
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
    map.on('resize', this.resize);
  }

  onRemove(): void {
    this.map?.off('resize', this.resize);
    this.clearMeshes();
    this.brickMat?.dispose();
    this.brickMat = undefined;
    this.brickTex?.dispose();
    this.brickTex = undefined;
    this.boxMat.dispose();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.signature = '';
  }

  private resize = (): void => {
    this.map?.triggerRepaint();
  };

  private clearMeshes(): void {
    for (const child of [...this.root.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      this.root.remove(child);
    }
  }

  /** Перестроить заборы/стены, если данные изменились. */
  setBarriers(data: BarrierData): void {
    // Только заборы/стены и ворота: препятствия остановок в меши заборов не входят.
    if (data.renderSignature === this.signature) return;
    this.signature = data.renderSignature;
    this.clearMeshes();
    this.boxes = new BoxBatch(false);
    this.bricks = new BoxBatch(true);
    for (const p of data.pieces) this.buildPiece(p);
    for (const g of data.gates) this.buildGate(g);
    this.commit(this.boxes, this.boxMat);
    this.commit(this.bricks, this.brickMaterial());
    this.map?.triggerRepaint();
  }

  private brickMaterial(): THREE.MeshLambertMaterial {
    if (!this.brickMat) {
      if (!this.brickTex) this.brickTex = makeBrickTexture();
      this.brickMat = new THREE.MeshLambertMaterial({ map: this.brickTex, side: THREE.DoubleSide });
    }
    return this.brickMat;
  }

  private commit(batch: BoxBatch, material: THREE.Material): void {
    if (batch.idx.length === 0) return;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(batch.pos.length);
    const nrm = new Float32Array(batch.nrm.length);
    for (let i = 0; i < batch.pos.length; i += 3) {
      // planar-метры → lon/lat → точный меркатор (через MercatorCoordinate), а не умножением на единый
      // масштаб: иначе стены уезжали бы на ~0.7% по широте относительно реального положения.
      const [lon, lat] = fromPlanar(batch.pos[i], batch.pos[i + 2]);
      const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
      pos[i] = m.x - REF_MERC.x;
      pos[i + 1] = m.y - REF_MERC.y;
      pos[i + 2] = batch.pos[i + 1] * REF_UNIT; // высота в метрах
      nrm[i] = batch.nrm[i];
      nrm[i + 1] = batch.nrm[i + 2];
      nrm[i + 2] = batch.nrm[i + 1];
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    if (batch.col.length > 0) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(batch.col), 3));
    if (batch.uv.length > 0) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(batch.uv), 2));
    geo.setIndex(batch.idx);
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  private buildPiece(p: BarrierPiece): void {
    if (p.style === 'brick') this.buildBrickWall(this.bricks, p);
    else if (p.style === 'wood') this.buildWood(this.boxes, p);
    else if (p.style === 'concrete') this.buildConcrete(this.boxes, p);
    else if (p.style === 'hedge') this.buildHedge(this.boxes, p);
    else this.buildMetal(this.boxes, p);
  }

  /** Металлический забор: столбы, перекладины и вертикальные прутья. */
  private buildMetal(b: BoxBatch, p: BarrierPiece): void {
    const { L, yaw, at } = pieceFrame(p);
    const H = p.height || BARRIER_DEFAULT_HEIGHT.metal;
    const nPosts = clampCount(Math.ceil(L / 2.4) + 1, 90);
    for (let i = 0; i < nPosts; i++) {
      const s = (i * L) / (nPosts - 1);
      const [x, z] = at(s);
      b.addBox(x, (H + 0.1) / 2, z, 0.07, H + 0.1, 0.07, POST_METAL, yaw);
      b.addBox(x, H + 0.13, z, 0.1, 0.06, 0.1, 0x2f3742, yaw);
    }
    const [mx, mz] = at(L / 2);
    b.addBox(mx, H - 0.04, mz, L, 0.055, 0.055, RAIL_METAL, yaw);
    b.addBox(mx, 0.22, mz, L, 0.05, 0.05, RAIL_METAL, yaw);
    b.addBox(mx, H * 0.55, mz, L, 0.035, 0.035, 0x46505e, yaw);
    const nBars = clampCount((L - 0.08) / 0.13, 600);
    const barH = Math.max(0.2, H - 0.32);
    const barY = 0.22 + barH / 2 + 0.02;
    for (let i = 0; i < nBars; i++) {
      const s = 0.05 + ((i + 0.5) * (L - 0.1)) / nBars;
      const [x, z] = at(s);
      b.addBox(x, barY, z, 0.028, barH, 0.028, i % 2 === 0 ? 0x5a6472 : 0x66707f, yaw);
    }
  }

  /** Деревянный забор: вертикальные доски, прожилины и столбы. */
  private buildWood(b: BoxBatch, p: BarrierPiece): void {
    const { L, dx, dz, yaw, at } = pieceFrame(p);
    const H = p.height || BARRIER_DEFAULT_HEIGHT.wood;
    // Перпендикуляр (влево от направления) для смещения прожилин за доски.
    const px = -dz, pz = dx;
    const nPosts = clampCount(Math.ceil(L / 2.0) + 1, 90);
    for (let i = 0; i < nPosts; i++) {
      const s = (i * L) / (nPosts - 1);
      const [x, z] = at(s);
      b.addBox(x, (H + 0.12) / 2, z, 0.11, H + 0.12, 0.11, POST_WOOD, yaw);
    }
    const [mx, mz] = at(L / 2);
    for (const ry of [0.38, H - 0.38]) {
      b.addBox(mx + px * -0.055, ry, mz + pz * -0.055, L, 0.09, 0.05, RAIL_WOOD, yaw);
    }
    const nPl = clampCount((L - 0.04) / 0.185, 600);
    for (let i = 0; i < nPl; i++) {
      const s = 0.04 + ((i + 0.5) * (L - 0.08)) / nPl;
      const [x, z] = at(s);
      const hVar = (i % 2 === 0 ? 0 : 0.035) + ((i * 7) % 3) * 0.012;
      const plankH = H + hVar - 0.03;
      b.addBox(x + px * 0.012, 0.05 + plankH / 2, z + pz * 0.012, 0.155, plankH, 0.04, PLANK_COLORS[i % PLANK_COLORS.length], yaw);
    }
  }

  /** Бетонный забор/стена из серых плит с рёбрами-стойками. */
  private buildConcrete(b: BoxBatch, p: BarrierPiece): void {
    const { L, yaw, at } = pieceFrame(p);
    const H = p.height || BARRIER_DEFAULT_HEIGHT.concrete;
    const n = clampCount(Math.round(L / 1.8), 400);
    const slabLen = L / n;
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) * slabLen;
      const [x, z] = at(s);
      // Цоколь.
      b.addBox(x, 0.06, z, slabLen, 0.12, 0.24, 0x6f7780, yaw);
      // Плита.
      const bodyH = Math.max(0.2, H - 0.18);
      b.addBox(x, 0.12 + bodyH / 2, z, slabLen - 0.16, bodyH, 0.13, SLAB_COLORS[i % SLAB_COLORS.length], yaw);
      // Верхняя кромка.
      b.addBox(x, H - 0.03, z, slabLen - 0.12, 0.06, 0.18, CONCRETE_CAP, yaw);
      // Небольшое углубление-полоса по центру плиты для «плиточности».
      b.addBox(x, 0.12 + bodyH * 0.5, z, slabLen - 0.3, 0.035, 0.15, 0x858e96, yaw);
    }
    // Стойки-рёбра между плитами и по краям.
    for (let i = 0; i <= n; i++) {
      const s = Math.min(L, Math.max(0, i * slabLen));
      const [x, z] = at(s);
      b.addBox(x, (H + 0.08) / 2, z, 0.16, H + 0.08, 0.25, CONCRETE_POST, yaw);
    }
  }

  /** Кирпичная стена: сплошная, с кирпичным узором (текстура), столбики-пилястры. */
  private buildBrickWall(b: BoxBatch, p: BarrierPiece): void {
    const { L, yaw, at } = pieceFrame(p);
    const H = p.height || BARRIER_DEFAULT_HEIGHT.brick;
    const [mx, mz] = at(L / 2);
    b.addBox(mx, H / 2, mz, L, H, 0.24, 0xffffff, yaw, 0.8);
    // Пилястры каждые ~3.6 м и по краям.
    const n = clampCount(Math.ceil(L / 3.6), 80);
    for (let i = 0; i <= n; i++) {
      const s = (i * L) / n;
      if (s > 0.2 && s < L - 0.2 && i % 1 === 0) { /* края и серединки */ }
      const [x, z] = at(s);
      b.addBox(x, (H + 0.12) / 2, z, 0.34, H + 0.12, 0.34, 0xffffff, yaw, 0.8);
    }
  }

  /** Живая изгородь: зелёный блок с «лохматыми» кочками сверху. */
  private buildHedge(b: BoxBatch, p: BarrierPiece): void {
    const { L, yaw, at } = pieceFrame(p);
    const H = p.height || BARRIER_DEFAULT_HEIGHT.hedge;
    const [mx, mz] = at(L / 2);
    b.addBox(mx, H * 0.45, mz, L, H * 0.9, 0.72, 0x2f6b2f, yaw);
    const n = clampCount(Math.round(L / 0.7), 400);
    const seg = L / n;
    const greens = [0x3a7d36, 0x468f40, 0x336f31, 0x4a9a44];
    for (let i = 0; i < n; i++) {
      const [x, z] = at((i + 0.5) * seg);
      const extra = 0.05 + ((i * 5) % 3) * 0.05;
      b.addBox(x, H * 0.9 + extra, z, seg * 0.92, 0.3 + extra * 2, 0.78, greens[i % greens.length], yaw);
    }
  }

  /** Ворота / калитка: столбики и открытые створки. */
  private buildGate(g: BarrierGate): void {
    const b = this.boxes;
    const H = g.height || 1.8;
    const dx = g.dx, dz = g.dz;
    const px = -dz, pz = dx; // перпендикуляр влево
    const yaw = Math.atan2(dz, dx);
    const postColor = g.style === 'wood' ? POST_WOOD : g.style === 'concrete' ? CONCRETE_POST : g.style === 'brick' ? BRICK_POST : POST_METAL;
    const postSize = g.kind === 'gate' ? 0.16 : 0.1;
    const postH = H + (g.kind === 'gate' ? 0.28 : 0.06);
    for (const side of [-1, 1]) {
      const x = g.x + dx * g.half * side, z = g.z + dz * g.half * side;
      b.addBox(x, postH / 2, z, postSize, postH, postSize, postColor, yaw);
      b.addBox(x, postH + 0.035, z, postSize * 1.3, 0.07, postSize * 1.3, 0x2f3742, yaw);
    }
    const open = 1.78; // угол открытия створок ~102°
    const cA = Math.cos(open), sA = Math.sin(open);
    const leafH = Math.max(0.8, Math.min(H - 0.25, 1.45));
    if (g.kind === 'gate') {
      const leafLen = g.half - postSize / 2 - 0.04;
      // Левая створка (шарнир у левого столба) открыта влево от линии преграды.
      const lhx = g.x - dx * (g.half - postSize / 2), lhz = g.z - dz * (g.half - postSize / 2);
      this.addLeaf(b, lhx, lhz, cA * dx + sA * px, cA * dz + sA * pz, leafLen, leafH, g.style);
      // Правая створка (шарнир у правого столба) — тоже влево, навстречу первой.
      const rhx = g.x + dx * (g.half - postSize / 2), rhz = g.z + dz * (g.half - postSize / 2);
      this.addLeaf(b, rhx, rhz, -cA * dx + sA * px, -cA * dz + sA * pz, leafLen, leafH, g.style);
    } else {
      const leafLen = 2 * g.half - postSize / 2 - 0.05;
      const hx = g.x - dx * (g.half - postSize / 2), hz = g.z - dz * (g.half - postSize / 2);
      this.addLeaf(b, hx, hz, cA * dx + sA * px, cA * dz + sA * pz, leafLen, leafH, g.style);
    }
  }

  /** Полотно створки: деревянные доски или металлическая рамка с прутьями. */
  private addLeaf(b: BoxBatch, hx: number, hz: number, ux: number, uz: number, len: number, h: number, style: BarrierStyle): void {
    if (len < 0.15) return;
    const yaw = Math.atan2(uz, ux);
    const at = (s: number): [number, number] => [hx + ux * s, hz + uz * s];
    const y0 = 0.12;
    const [cx, cz] = at(len / 2);
    if (style === 'wood') {
      b.addBox(cx, y0 + 0.05, cz, len, 0.08, 0.05, RAIL_WOOD, yaw);
      b.addBox(cx, y0 + h - 0.05, cz, len, 0.08, 0.05, RAIL_WOOD, yaw);
      const nPl = clampCount(len / 0.19, 60);
      for (let i = 0; i < nPl; i++) {
        const [x, z] = at(((i + 0.5) * len) / nPl);
        b.addBox(x, y0 + h / 2, z, 0.15, h, 0.04, PLANK_COLORS[i % PLANK_COLORS.length], yaw);
      }
      return;
    }
    const frame = RAIL_METAL;
    b.addBox(cx, y0 + h - 0.03, cz, len, 0.06, 0.05, frame, yaw);
    b.addBox(cx, y0 + 0.03, cz, len, 0.06, 0.05, frame, yaw);
    b.addBox(cx, y0 + h * 0.5, cz, len, 0.035, 0.035, frame, yaw);
    for (const s of [0.03, len - 0.03]) {
      const [x, z] = at(s);
      b.addBox(x, y0 + h / 2, z, 0.06, h, 0.05, frame, yaw);
    }
    const nBars = clampCount((len - 0.1) / 0.13, 60);
    for (let i = 0; i < nBars; i++) {
      const [x, z] = at(0.07 + ((i + 0.5) * (len - 0.14)) / nBars);
      b.addBox(x, y0 + h / 2, z, 0.028, Math.max(0.1, h - 0.08), 0.028, i % 2 === 0 ? 0x5a6472 : 0x66707f, yaw);
    }
  }

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.map || this.root.children.length === 0) return;
    const projection = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix);
    const translation = new THREE.Matrix4().makeTranslation(REF_MERC.x, REF_MERC.y, REF_MERC.z);
    const viewProjection = projection.multiply(translation);
    this.camera.projectionMatrix.copy(viewProjection);
    this.camera.projectionMatrixInverse.copy(viewProjection).invert();
    this.camera.matrixWorld.identity();
    this.camera.matrixWorldInverse.identity();
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
