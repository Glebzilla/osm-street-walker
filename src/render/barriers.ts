import type { OsmData } from '../osm/types';

/**
 * Заборы и стены: сбор из OSM-данных, проёмы ворот/калиток и столкновения.
 * Всё считается в локальной planar-системе (метры): x — восток, z — север,
 * относительно PLANAR_REF (центр Казани). Пригодно и для 3D-слоя, и для физики.
 */

export type BarrierStyle = 'metal' | 'wood' | 'brick' | 'concrete' | 'hedge';
export type GateKind = 'gate' | 'wicket' | 'door';

export interface BarrierPiece {
  ax: number; az: number;
  bx: number; bz: number;
  style: BarrierStyle;
  height: number;
}

export interface BarrierGate {
  id: number;
  /** Центр проёма (на линии преграды). */
  x: number; z: number;
  /** Единичный вектор вдоль преграды. */
  dx: number; dz: number;
  kind: GateKind;
  /** Половина ширины проёма, м. */
  half: number;
  /** Материал преграды — для створок и столбиков. */
  style: BarrierStyle;
  height: number;
}

/** Препятствие-отрезок (например, элементы остановок): только столкновения, не рисуется как забор. */
export interface Obstacle {
  ax: number; az: number;
  bx: number; bz: number;
  /** Можно ли перепрыгнуть пробелом (скамейка, урна — да; стены навеса, столбы, люди — нет). */
  vaultable: boolean;
}

export interface BarrierData {
  pieces: BarrierPiece[];
  gates: BarrierGate[];
  /** Препятствия остановок (навес, скамейка, урна, табло, фонарь, человечки) — только для столкновений. */
  obstacles: Obstacle[];
  cells: Map<string, number[]>;
  cell: number;
  /** Подпись для 3D-слоя заборов (только pieces + gates). */
  renderSignature: string;
  signature: string;
}

export const PLANAR_REF: [number, number] = [49.1064, 55.7963]; // lon, lat
export const PLANAR_KX = 111320 * Math.cos((PLANAR_REF[1] * Math.PI) / 180);
export const PLANAR_KY = 110540;

export function toPlanar(lon: number, lat: number): [number, number] {
  return [(lon - PLANAR_REF[0]) * PLANAR_KX, (lat - PLANAR_REF[1]) * PLANAR_KY];
}

export function fromPlanar(x: number, z: number): [number, number] {
  return [PLANAR_REF[0] + x / PLANAR_KX, PLANAR_REF[1] + z / PLANAR_KY];
}

/** Половина ширины проёма: ворота — под машину, калитка — под человека. */
export const GATE_HALF: Record<GateKind, number> = { gate: 2.0, wicket: 0.7, door: 0.55 };

export const BARRIER_DEFAULT_HEIGHT: Record<BarrierStyle, number> = {
  metal: 1.5, wood: 1.7, brick: 2.1, concrete: 2.0, hedge: 1.5,
};

/** Ключ ворот/калитки в OSM: barrier=gate | wicket | door. */
export function gateKindOf(tags: Record<string, string> | undefined): GateKind | null {
  const b = (tags?.barrier ?? '').trim().toLowerCase();
  if (b === 'gate') return 'gate';
  if (b === 'wicket') return 'wicket';
  if (b === 'door') return 'door';
  return null;
}

function hasWord(raw: string, words: string[]): boolean {
  return words.some((w) => raw.includes(w));
}

function clampHeight(v: number): number {
  return Math.max(0.4, Math.min(8, v));
}

/** Высота из тега height: «2», «2.2 m», «220 cm», «6'» и т.п. */
export function parseBarrierHeight(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const s = raw.trim().toLowerCase().replace(',', '.');
  const ft = s.match(/(\d+(?:\.\d+)?)\s*['′]/);
  if (ft) {
    const inch = s.match(/['′]\s*(\d+(?:\.\d+)?)/);
    return clampHeight(Number(ft[1]) * 0.3048 + (inch ? Number(inch[1]) * 0.0254 : 0));
  }
  const num = s.match(/(\d+(?:\.\d+)?)/);
  if (!num) return fallback;
  let v = Number(num[1]);
  if (/\bcm\b|см/.test(s)) v /= 100;
  return clampHeight(v);
}

/**
 * Стиль забора/стены по тегам:
 *  metal — металл (прутья), wood — дерево (доски), brick — кирпич (узор),
 *  concrete — бетон (серые плиты), hedge — живая изгородь.
 * По умолчанию: забор — металлический, стена — бетонная.
 */
export function barrierStyleFor(tags: Record<string, string>): { style: BarrierStyle; height: number } | null {
  const barrier = (tags.barrier ?? '').trim().toLowerCase();
  if (!['fence', 'wall', 'retaining_wall', 'hedge'].includes(barrier)) return null;
  const material = (tags.material ?? '').trim().toLowerCase();
  const fenceType = (tags.fence_type ?? '').trim().toLowerCase();
  const wall = (tags.wall ?? '').trim().toLowerCase();
  let style: BarrierStyle;
  if (barrier === 'hedge' || hasWord(fenceType, ['hedge'])) {
    style = 'hedge';
  } else if (
    hasWord(material, ['metal', 'steel', 'iron', 'alumin', 'wrought', 'forged', 'profiled'])
    || hasWord(fenceType, ['metal', 'chain_link', 'chain-link', 'wire', 'railing', 'bars', 'iron', 'steel', 'mesh'])
    || hasWord(wall, ['metal', 'steel', 'iron'])
  ) {
    style = 'metal';
  } else if (
    hasWord(material, ['wood', 'timber', 'plank', 'board'])
    || hasWord(fenceType, ['wood', 'plank', 'board', 'picket', 'timber', 'slat', 'log'])
    || hasWord(wall, ['wood', 'timber', 'log'])
  ) {
    style = 'wood';
  } else if (
    hasWord(material, ['brick'])
    || hasWord(fenceType, ['brick'])
    || hasWord(wall, ['brick'])
  ) {
    style = 'brick';
  } else if (
    hasWord(material, ['concrete', 'cement', 'stone', 'masonry', 'block', 'precast'])
    || hasWord(fenceType, ['concrete', 'stone', 'masonry', 'panel', 'slab'])
    || hasWord(wall, ['concrete', 'stone', 'masonry', 'dry_stone', 'block'])
  ) {
    style = 'concrete';
  } else {
    style = barrier === 'fence' ? 'metal' : 'concrete';
  }
  const fallback = BARRIER_DEFAULT_HEIGHT[style];
  const height = tags.height ? parseBarrierHeight(tags.height, fallback) : fallback;
  return { style, height };
}

function emptyData(): BarrierData {
  return { pieces: [], gates: [], obstacles: [], cells: new Map(), cell: 24, renderSignature: '', signature: '' };
}

const EMPTY_BARRIERS: BarrierData = emptyData();

/** Собирает куски заборов/стен (уже с вырезанными проёмами) и ворота/калитки. */
export function collectBarriers(data: OsmData): BarrierData {
  const pieces: BarrierPiece[] = [];
  const gateNodes: Array<{ id: number; x: number; z: number; kind: GateKind }> = [];
  const gateBest = new Map<number, { dist: number; seg: BarrierPiece; t: number }>();

  for (const node of data.nodes.values()) {
    if (!node.tags) continue;
    const kind = gateKindOf(node.tags);
    if (!kind) continue;
    const [x, z] = toPlanar(node.lon, node.lat);
    gateNodes.push({ id: node.id, x, z, kind });
  }

  const MAX_PIECES = 6000;
  const ways = [...data.ways.values()].sort((a, b) => a.id - b.id);
  for (const way of ways) {
    if (pieces.length >= MAX_PIECES) break;
    const st = barrierStyleFor(way.tags ?? {});
    if (!st) continue;
    const pts: Array<[number, number, number]> = [];
    for (const nid of way.nodes) {
      const n = data.nodes.get(nid);
      if (!n) continue;
      const [x, z] = toPlanar(n.lon, n.lat);
      pts.push([x, z, nid]);
    }
    for (let i = 1; i < pts.length; i++) {
      const [ax, az, aId] = pts[i - 1];
      const [bx, bz, bId] = pts[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      const cuts: Array<[number, number]> = [];
      const minX = Math.min(ax, bx) - 3, maxX = Math.max(ax, bx) + 3;
      const minZ = Math.min(az, bz) - 3, maxZ = Math.max(az, bz) + 3;
      for (const g of gateNodes) {
        if (g.x < minX || g.x > maxX || g.z < minZ || g.z > maxZ) continue;
        const t = Math.max(0, Math.min(1, ((g.x - ax) * ux + (g.z - az) * uz) / len));
        const px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
        const d = Math.hypot(g.x - px, g.z - pz);
        const isVertex = g.id === aId || g.id === bId;
        if (isVertex ? d > 0.6 : d > 1.1) continue;
        const half = GATE_HALF[g.kind];
        const s = t * len;
        cuts.push([s - half, s + half]);
        const prev = gateBest.get(g.id);
        if (!prev || d < prev.dist) {
          gateBest.set(g.id, { dist: d, seg: { ax, az, bx, bz, style: st.style, height: st.height }, t });
        }
      }
      cuts.sort((a, b) => a[0] - b[0]);
      const pushPiece = (s0: number, s1: number): void => {
        if (pieces.length >= MAX_PIECES) return;
        const p0 = Math.max(0, s0), p1 = Math.min(len, s1);
        if (p1 - p0 < 0.12) return;
        pieces.push({
          ax: ax + ux * p0, az: az + uz * p0,
          bx: ax + ux * p1, bz: az + uz * p1,
          style: st.style, height: st.height,
        });
      };
      let cur = 0;
      for (const [c0, c1] of cuts) {
        if (c0 > cur) pushPiece(cur, c0);
        cur = Math.max(cur, c1);
      }
      if (cur < len) pushPiece(cur, len);
    }
  }

  const gates: BarrierGate[] = [];
  for (const g of gateNodes) {
    const best = gateBest.get(g.id);
    if (!best) continue;
    const seg = best.seg;
    const sl = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az) || 1;
    const dx = (seg.bx - seg.ax) / sl, dz = (seg.bz - seg.az) / sl;
    const t = Math.max(0, Math.min(1, ((g.x - seg.ax) * dx + (g.z - seg.az) * dz) / sl));
    gates.push({
      id: g.id, x: seg.ax + (seg.bx - seg.ax) * t, z: seg.az + (seg.bz - seg.az) * t,
      dx, dz, kind: g.kind, half: GATE_HALF[g.kind], style: seg.style, height: seg.height,
    });
  }

  const out = emptyData();
  out.pieces = pieces;
  out.gates = gates;
  out.renderSignature = pieces.map((p) =>
    p.style + p.height.toFixed(2) + ':' + p.ax.toFixed(2) + ',' + p.az.toFixed(2) + ',' + p.bx.toFixed(2) + ',' + p.bz.toFixed(2),
  ).join(';') + '#' + gates.map((g) =>
    g.kind + g.style + g.half.toFixed(2) + g.height.toFixed(2) + ':' + g.x.toFixed(2) + ',' + g.z.toFixed(2) + ',' + g.dx.toFixed(3) + ',' + g.dz.toFixed(3),
  ).join(';');
  rebuildBarrierIndex(out);
  return out;
}

// ── Геометрия для столкновений ──────────────────────────────────────────────

export function pointSegDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function orient(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

export function segsIntersect(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const o1 = orient(ax, az, bx, bz, cx, cz);
  const o2 = orient(ax, az, bx, bz, dx, dz);
  const o3 = orient(cx, cz, dx, dz, ax, az);
  const o4 = orient(cx, cz, dx, dz, bx, bz);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return false;
}

/** Пересобирает пространственный индекс столкновений: куски заборов/стен + препятствия остановок. */
export function rebuildBarrierIndex(data: BarrierData): void {
  data.cells = new Map();
  const cell = data.cell || 24;
  const add = (i: number, ax: number, az: number, bx: number, bz: number): void => {
    const x0 = Math.floor((Math.min(ax, bx) - 1.5) / cell);
    const x1 = Math.floor((Math.max(ax, bx) + 1.5) / cell);
    const z0 = Math.floor((Math.min(az, bz) - 1.5) / cell);
    const z1 = Math.floor((Math.max(az, bz) + 1.5) / cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cx + ',' + cz;
        const list = data.cells.get(key);
        if (list) list.push(i);
        else data.cells.set(key, [i]);
      }
    }
  };
  for (let i = 0; i < data.pieces.length; i++) {
    const p = data.pieces[i];
    add(i, p.ax, p.az, p.bx, p.bz);
  }
  for (let i = 0; i < data.obstacles.length; i++) {
    const o = data.obstacles[i];
    add(data.pieces.length + i, o.ax, o.az, o.bx, o.bz);
  }
  data.signature = data.renderSignature + '#' + data.obstacles.map((o) =>
    o.ax.toFixed(2) + ',' + o.az.toFixed(2) + ',' + o.bx.toFixed(2) + ',' + o.bz.toFixed(2) + (o.vaultable ? 'v' : '-'),
  ).join(';');
}

interface Collider { ax: number; az: number; bx: number; bz: number; index: number; }

function boxColliders(data: BarrierData, minX: number, minZ: number, maxX: number, maxZ: number): Collider[] {
  const cell = data.cell;
  const x0 = Math.floor(minX / cell), x1 = Math.floor(maxX / cell);
  const z0 = Math.floor(minZ / cell), z1 = Math.floor(maxZ / cell);
  const seen = new Set<number>();
  const out: Collider[] = [];
  const add = (index: number): void => {
    if (seen.has(index)) return;
    seen.add(index);
    if (index < data.pieces.length) {
      const p = data.pieces[index];
      out.push({ ax: p.ax, az: p.az, bx: p.bx, bz: p.bz, index });
    } else {
      const o = data.obstacles[index - data.pieces.length];
      if (o) out.push({ ax: o.ax, az: o.az, bx: o.bx, bz: o.bz, index });
    }
  };
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const list = data.cells.get(cx + ',' + cz);
      if (!list) continue;
      for (const idx of list) add(idx);
    }
  }
  return out;
}

function hasColliders(data: BarrierData | null): data is BarrierData {
  return !!data && (data.pieces.length > 0 || data.obstacles.length > 0);
}

export interface MoveResult { x: number; z: number; blocked: boolean; }

/**
 * Двигает точку из P в Q с учётом заборов/стен и препятствий остановок (радиус игрока radius):
 * нельзя проходить сквозь, можно скользить вдоль. Проёмы ворот и калиток — уже вырезанные куски.
 */
export function resolveBarrierMove(data: BarrierData | null, px: number, pz: number, qx: number, qz: number, radius = 0.32): MoveResult {
  if (!hasColliders(data)) return { x: qx, z: qz, blocked: false };
  const near = boxColliders(data, Math.min(px, qx) - radius - 0.2, Math.min(pz, qz) - radius - 0.2, Math.max(px, qx) + radius + 0.2, Math.max(pz, qz) + radius + 0.2);
  if (near.length === 0) return { x: qx, z: qz, blocked: false };
  const blocked = (ax: number, az: number, bx: number, bz: number): boolean => {
    for (const s of near) {
      if (segsIntersect(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz)) return true;
      const dP = pointSegDist(ax, az, s.ax, s.az, s.bx, s.bz);
      const dQ = pointSegDist(bx, bz, s.ax, s.az, s.bx, s.bz);
      if (dQ < radius && (dP >= radius || dQ < dP - 1e-6)) return true;
    }
    return false;
  };
  if (!blocked(px, pz, qx, qz)) return { x: qx, z: qz, blocked: false };
  if (Math.abs(qx - px) > 1e-6 && !blocked(px, pz, qx, pz)) return { x: qx, z: pz, blocked: true };
  if (Math.abs(qz - pz) > 1e-6 && !blocked(px, pz, px, qz)) return { x: px, z: qz, blocked: true };
  return { x: px, z: pz, blocked: true };
}

/** Ближайшая преграда, через которую можно перелезть (заборы/стены и низкие препятствия вроде скамейки/урны). */
export function nearestBarrierForVault(data: BarrierData | null, x: number, z: number, maxDist: number): { piece: { ax: number; az: number; bx: number; bz: number }; t: number; dist: number } | null {
  if (!hasColliders(data)) return null;
  const near = boxColliders(data, x - maxDist - 0.5, z - maxDist - 0.5, x + maxDist + 0.5, z + maxDist + 0.5);
  let best: { piece: { ax: number; az: number; bx: number; bz: number }; t: number; dist: number } | null = null;
  for (const s of near) {
    if (s.index >= data.pieces.length) {
      const o = data.obstacles[s.index - data.pieces.length];
      if (!o || !o.vaultable) continue;
    }
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
    const d = Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t));
    if (d <= maxDist && (!best || d < best.dist)) best = { piece: { ax: s.ax, az: s.az, bx: s.bx, bz: s.bz }, t, dist: d };
  }
  return best;
}

/** Минимальное расстояние от точки до любой преграды/препятствия (для проверки места приземления после перелезания). */
export function distanceToBarriers(data: BarrierData | null, x: number, z: number, radius: number): number {
  if (!hasColliders(data)) return Infinity;
  let best = Infinity;
  for (const s of boxColliders(data, x - radius, z - radius, x + radius, z + radius)) {
    best = Math.min(best, pointSegDist(x, z, s.ax, s.az, s.bx, s.bz));
  }
  return best;
}
