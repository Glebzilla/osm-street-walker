import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './style.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { CharacterLayer, DEFAULT_CHARACTER, type CharacterConfig } from './character3d';
import { fetchBBox } from './osm/api';
import { Signals3DLayer } from './render/signals3d';
import { TrafficLights3DLayer } from './render/lights3d';
import { StopAmenities3DLayer, collectStopObstacles, type AmenityPlatform } from './render/amenities3d';
import { Xmas3DLayer } from './render/xmas3d';
import { Barriers3DLayer } from './render/barriers3d';
import {
  collectBarriers, rebuildBarrierIndex, resolveBarrierMove, nearestBarrierForVault, distanceToBarriers, toPlanar, fromPlanar,
  type BarrierData,
} from './render/barriers';
import { emptyData, type BBox, type LonLat, type OsmData, type OsmNode, type OsmWay } from './osm/types';
import {
  PRESETS, PRESET_BY_ID, presetsForGeom, findMatchingPreset, tagValuesFor, iconForTagKey,
  iconForTagValue, colorForTags, describeTag, labelForKey, addableTagsFor, type GeomKind, type Preset,
} from './presets';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

// ── Константы ────────────────────────────────────────────────────────────────
const DEFAULT_CENTER: [number, number] = [49.1064, 55.7963]; // Казань, центр
const params = new URLSearchParams(window.location.search);
const rawLon = params.get('lon');
const rawLat = params.get('lat');
const initialLon = rawLon !== null && rawLon.trim() !== '' ? Number(rawLon) : NaN;
const initialLat = rawLat !== null && rawLat.trim() !== '' ? Number(rawLat) : NaN;
const startLon = Number.isFinite(initialLon) && Math.abs(initialLon) <= 180 ? initialLon : DEFAULT_CENTER[0];
const startLat = Number.isFinite(initialLat) && Math.abs(initialLat) <= 85 ? initialLat : DEFAULT_CENTER[1];
const AIM_MAX_M = 18;
const PLAYER_RADIUS_M = 0.32; // радиус героя для столкновений с заборами/стенами, м
// Базовая скорость ×1 ≈ 8.3 км/ч; ×12 — ровно 100 км/ч (27.78 м/с).
const MAX_SPEED_KMH = 100;
const BASE_SPEED = MAX_SPEED_KMH / 3.6 / 12; // м/с при ×1 (≈ 2.315)
// Свободная камера вокруг человечка: yaw/pitch крутятся мышью, зум — колесом.
const CAM_PITCH_DEFAULT = 62;
const CAM_PITCH_MIN = 10; // можно опустить камеру почти до уровня улицы (чуть выше горизонта)
const CAM_PITCH_MAX = 82;
const CAM_AHEAD_M = 3.6;
const ORBIT_DEG_PER_PX = 0.28; // поворот камеры на пиксель перетаскивания по горизонтали
const PITCH_DEG_PER_PX = 0.2; // наклон камеры на пиксель по вертикали
// Позиция, ракурс камеры, направление героя и зум сохраняются в адресной строке (lon, lat, yaw, pitch, heading, zoom):
// перезагрузка страницы возвращает ровно туда же и с тем же видом, а ссылкой можно поделиться.
const ZOOM_DEFAULT = 19.9;
const numParam = (name: string): number | null => {
  const raw = params.get(name);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};
const normDeg = (value: number): number => ((value % 360) + 360) % 360;
const startZoom = Math.max(15, Math.min(21, numParam('zoom') ?? ZOOM_DEFAULT));
const startYaw = normDeg(numParam('yaw') ?? 0);
const startPitch = Math.max(CAM_PITCH_MIN, Math.min(CAM_PITCH_MAX, numParam('pitch') ?? CAM_PITCH_DEFAULT));
const startHeading = normDeg(numParam('heading') ?? startYaw);
// Прыжки и «распрыг» (bunny hop в духе Quake/CS): серия прыжков без паузы на земле разгоняет и поднимает выше.
const GRAVITY = 20; // м/с²
const JUMP_BASE_HEIGHT = 0.95; // высота обычного прыжка, м (герой ~1.9 м)
const JUMP_BASE_V = Math.sqrt(2 * GRAVITY * JUMP_BASE_HEIGHT); // начальная скорость прыжка, м/с
const BHOP_WINDOW = 0.26; // с после приземления: успеть прыгнуть снова, чтобы серия продолжилась
const BHOP_SPEED_GAIN = 0.07; // +7% горизонтальной скорости за каждый прыжок серии
const BHOP_MAX_SPEED_MUL = 1.9; // потолок разгона относительно обычной скорости
const BHOP_JUMP_GAIN = 0.045; // +4.5% начальной скорости прыжка за каждый прыжок серии
const BHOP_MAX_CHAIN = 8; // максимум шагов серии (высота прыжка до ×1.36)
const AIR_STRAFE_ACCEL = 6.5; // м/с² — подруливание стрейфом в воздухе
const GROUND_ACCEL = 30; // м/с² — разгон на земле
const GROUND_DECEL = 24; // м/с² — торможение на земле
const AREA_HALF_LAT = 0.0018;
const AREA_HALF_LON = 0.0030;
const CHAR_KEY = 'osm-street-walker.character.v1';
const MARKER_COLORS = ['#ffd84a', '#4db5ff', '#ff7ad9', '#5be37f', '#b589ff', '#ffa63d', '#4be3e0', '#ff5d6c'];

// ── DOM ──────────────────────────────────────────────────────────────────────
const $id = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const mapEl = $id('map');
const addressEl = $id('address');
const coordsEl = $id('coords');
const presetListEl = $id('preset-list');
const selectedBoxEl = $id('selected-box');
const selectedKindEl = $id('selected-kind');
const selectedTagsEl = $id('selected-tags');
const historyListEl = $id('history-list');
const undoBtn = $id<HTMLButtonElement>('undo-btn');
const redoBtn = $id<HTMLButtonElement>('redo-btn');
const exportBtn = $id<HTMLButtonElement>('export-btn');
const statusEl = $id('status-msg');
const loadingEl = $id('loading');
const ringMenuEl = $id('ring-menu');
const ringInfoEl = $id('ring-info');
const charModalEl = $id('char-modal');
const charFormEl = $id('char-form');
const charPreviewEl = $id<HTMLCanvasElement>('char-preview');
const teleportModalEl = $id('teleport-modal');
const teleportInputEl = $id<HTMLInputElement>('teleport-input');
const teleportStatusEl = $id('teleport-status');
const teleportGoBtn = $id<HTMLButtonElement>('teleport-go');
const teleportFlashEl = $id('teleport-flash');
const favBarEl = $id('fav-bar');
const favSepEl = $id('fav-sep');
const presetModalEl = $id('preset-modal');
const presetTitleEl = $id('preset-title');
const presetNameEl = $id<HTMLInputElement>('preset-name');
const presetIconEl = $id<HTMLInputElement>('preset-icon');
const presetEmojiRowEl = $id('preset-emoji-row');
const presetGeomRowEl = $id('preset-geom-row');
const presetTagsEl = $id('preset-tags');
const presetFromSelectionBtn = $id<HTMLButtonElement>('preset-from-selection');
const presetTagAddBtn = $id<HTMLButtonElement>('preset-tag-add');
const presetDeleteBtn = $id<HTMLButtonElement>('preset-delete');
const presetStatusEl = $id('preset-status');
const saveAsPresetBtn = $id<HTMLButtonElement>('save-as-preset-btn');
const customPresetAddBtn = $id<HTMLButtonElement>('custom-preset-add');

// ── Состояние мира ───────────────────────────────────────────────────────────
const data: OsmData = emptyData();
const dirtyNodes = new Set<number>();
const dirtyWays = new Set<number>();
const newNodes = new Set<number>();
const newWays = new Set<number>();
const deletedNodes = new Set<number>();
const deletedWays = new Set<number>();
let nextNodeId = -100001;
let nextWayId = -10001;

const player = { lon: startLon, lat: startLat, heading: startHeading, vx: 0, vz: 0 };
/** Камера: yaw — куда она смотрит (0 — север), pitch — наклон. Крутится только мышью, за персонажем не доворачивается. */
const cam = { yaw: startYaw, pitch: startPitch };
/** Вертикальная физика и серия прыжков («распрыг»). */
const motion = { z: 0, vy: 0, grounded: true, landAt: -1e9, lastJumpAt: -1e9, chain: 0 };
/** Перелезание через забор/стену по пробелу: бросок из (sx, sz) в (ex, ez) по дуге за dur мс. */
let vaultState: { sx: number; sz: number; ex: number; ez: number; start: number; dur: number; peak: number } | null = null;
const keys = new Set<string>();
let spaceHeld = false;
/** Идёт телепорт (вспышка): ввод заблокирован до конца эффекта. */
let teleporting = false;
let speedMul = 2;
let walkPhase = 0;

// Выделение / рисование / перетаскивание
type SelKind = 'node' | 'way';
interface Selection { kind: SelKind; id: number; geom: GeomKind; }
let selection: Selection | null = null;
let drawGeom: GeomKind | null = null;
let activePresetId: string | null = null;
let draftPoints: LonLat[] = [];
let grabbedNodeId: number | null = null;
let grabOldPoint: LonLat | null = null;
let grabSource: 'space' | 'mouse' | 'move' = 'space';
interface PointerDownState {
  /** Координаты нажатия (клиентские, px). */
  startX: number; startY: number; lastX: number; lastY: number;
  nodeId: number | null;
  dragging: boolean;
  /** Вращение камеры вокруг человечка. */
  orbit: boolean;
  moved: boolean;
  button: number;
}
let pointerDown: PointerDownState | null = null;
let pointerPx = { x: window.innerWidth / 2, y: window.innerHeight * 0.43 };
let aimLon = startLon;
let aimLat = startLat + 0.00004;

// История
interface HistoryEntry { label: string; undo: () => void; redo: () => void; }
const historyEntries: HistoryEntry[] = [];
let historyIndex = 0;

// Загрузка областей
const loadedBBoxes: BBox[] = [];
let loadingArea = false;
let lastLoadPoint: LonLat | null = null;
let queuedLoad: LonLat | null = null;

// Обратное геокодирование
let lastGeocodePoint: LonLat | null = null;
let lastGeocodeAt = 0;
let geocodeSeq = 0;

// Символы/цвета для 3D-человечка
function loadCharacter(): CharacterConfig {
  try {
    const raw = localStorage.getItem(CHAR_KEY);
    if (raw) {
      const cfg = JSON.parse(raw) as Partial<CharacterConfig>;
      if (cfg && (cfg.gender === 'boy' || cfg.gender === 'girl')) {
        return { ...DEFAULT_CHARACTER, ...cfg } as CharacterConfig;
      }
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_CHARACTER };
}
let characterConfig = loadCharacter();
let hasSavedCharacter = false;
try { hasSavedCharacter = !!localStorage.getItem(CHAR_KEY); } catch { /* ignore */ }

// ── Карта ────────────────────────────────────────────────────────────────────
const map = new maplibregl.Map({
  container: mapEl,
  style: {
    version: 8,
    sources: {
      esri: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
    },
    layers: [{ id: 'esri', type: 'raster', source: 'esri' }],
  } as never,
  center: [player.lon, player.lat],
  zoom: startZoom,
  pitch: startPitch,
  bearing: startYaw,
  attributionControl: false,
  dragPan: false,
  dragRotate: false,
  keyboard: false,
  doubleClickZoom: false,
  touchZoomRotate: false,
  maxZoom: 21,
  minZoom: 15,
}) as MapLibreMap;

// Атрибуция — в левом верхнем углу, зум — в правом верхнем: низ справа занят растущей панелью истории.
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

const characterLayer = new CharacterLayer(characterConfig);
const signalsLayer = new Signals3DLayer();
const trafficLights3d = new TrafficLights3DLayer();
// Остановки из проекта с маршрутами (навес, скамейка, мусорка, табло, фонарь, тактильная плитка, человечки)
// и зимние 3D-объекты (ёлки, ярмарки, катки, подсветка, лыжные трассы и т.п.) — готовые модели.
const stops3d = new StopAmenities3DLayer();
const xmas3d = new Xmas3DLayer();
// Заборы и стены: 3D-модели по материалу + столкновения (не пройти сквозь; проёмы ворот/калиток свободны).
const barriers3d = new Barriers3DLayer();
let barrierData: BarrierData | null = null;

// ── Геометрия / классификация ────────────────────────────────────────────────
function isWayDeleted(id: number): boolean { return deletedWays.has(id); }
function isNodeDeleted(id: number): boolean { return deletedNodes.has(id); }
function isWayArea(way: OsmWay): boolean {
  const tags = way.tags ?? {};
  const closed = way.nodes.length >= 4 && way.nodes[0] === way.nodes[way.nodes.length - 1];
  if (!closed) return false;
  if (tags.area === 'no') return false;
  if (tags.area === 'yes' && !tags.highway) return true;
  if (tags.building || tags['building:part'] || tags.landuse || tags.leisure || tags.amenity || tags.tourism || tags.historic || tags.shop || tags.office || tags.craft) return true;
  if (tags.natural && !['tree_row', 'cliff', 'ridge', 'arete', 'coastline'].includes(tags.natural)) return true;
  if (tags.waterway === 'riverbank' || tags.waterway === 'dock') return true;
  if (tags.man_made && tags.man_made !== 'pipeline' && tags.man_made !== 'embankment') return true;
  if (tags.railway === 'platform' || tags.public_transport === 'platform') return true;
  return false;
}
function liveNodePoint(id: number): LonLat | null {
  if (isNodeDeleted(id)) return null;
  const node = data.nodes.get(id);
  return node ? [node.lon, node.lat] : null;
}
function wayCoords(way: OsmWay): LonLat[] {
  const out: LonLat[] = [];
  for (const id of way.nodes) {
    const pt = liveNodePoint(id);
    if (pt) out.push(pt);
  }
  return out;
}
function metersPerLon(lat: number): number { return 111320 * Math.cos((lat * Math.PI) / 180); }
const M_PER_LAT = 110540;

function geomForWay(way: OsmWay): GeomKind { return isWayArea(way) ? 'area' : 'line'; }
function geomForNode(node: OsmNode): GeomKind { return 'point'; }

function selectedNode(): OsmNode | null {
  if (!selection || selection.kind !== 'node') return null;
  return data.nodes.get(selection.id) ?? null;
}
function selectedWay(): OsmWay | null {
  if (!selection || selection.kind !== 'way') return null;
  return data.ways.get(selection.id) ?? null;
}
function selectedTags(): Record<string, string> {
  const node = selectedNode();
  if (node) return node.tags;
  const way = selectedWay();
  return way ? way.tags : {};
}

// ── Статус / загрузка ────────────────────────────────────────────────────────
let statusTimer: number | undefined;
function setStatus(text: string, warn = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle('warn', warn);
  statusEl.classList.add('visible');
  if (statusTimer !== undefined) window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => statusEl.classList.remove('visible'), warn ? 4200 : 2600);
}
function setLoading(text: string | null): void {
  if (text) { loadingEl.textContent = text; loadingEl.classList.remove('hidden'); }
  else loadingEl.classList.add('hidden');
}

// ── Загрузка OSM ─────────────────────────────────────────────────────────────
async function ensureAreaAround(lon: number, lat: number): Promise<void> {
  if (loadingArea) { queuedLoad = [lon, lat]; return; }
  loadingArea = true;
  setLoading('Загрузка OSM…');
  const bbox: BBox = {
    west: lon - AREA_HALF_LON,
    south: lat - AREA_HALF_LAT,
    east: lon + AREA_HALF_LON,
    north: lat + AREA_HALF_LAT,
  };
  try {
    const loaded = await fetchBBox(bbox);
    mergeLoadedData(loaded);
    loadedBBoxes.push(bbox);
    lastLoadPoint = [lon, lat];
    refreshWorld();
    void updateAddress(true);
  } catch (error) {
    setStatus('Не удалось загрузить OSM: ' + (error instanceof Error ? error.message : String(error)), true);
    window.setTimeout(() => { if (!loadingArea) void ensureAreaAround(lon, lat); }, 4000);
  } finally {
    loadingArea = false;
    setLoading(null);
    if (queuedLoad) { const q = queuedLoad; queuedLoad = null; void ensureAreaAround(q[0], q[1]); }
  }
}
function mergeLoadedData(loaded: OsmData): void {
  for (const [id, node] of loaded.nodes) {
    if (newNodes.has(id) || dirtyNodes.has(id) || deletedNodes.has(id)) continue;
    const old = data.nodes.get(id);
    if (!old) data.nodes.set(id, node);
    else { old.version = node.version; old.lat = node.lat; old.lon = node.lon; old.tags = node.tags; }
  }
  for (const [id, way] of loaded.ways) {
    if (newWays.has(id) || dirtyWays.has(id) || deletedWays.has(id)) continue;
    const old = data.ways.get(id);
    if (!old) data.ways.set(id, way);
    else { old.version = way.version; old.nodes = way.nodes; old.tags = way.tags; }
  }
}
function pointInBBox(b: BBox, lon: number, lat: number): boolean {
  return lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;
}

// ── Построение слоёв карты ───────────────────────────────────────────────────
function isSelected(kind: SelKind, id: number): boolean {
  return !!selection && selection.kind === kind && selection.id === id;
}
function featureCollection(features: object[]): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features } as unknown as GeoJSON.FeatureCollection;
}
function polyFeature(way: OsmWay, coords: LonLat[], color: string, selected: boolean): object {
  const ring = coords.slice();
  const first = ring[0]; const last = ring[ring.length - 1];
  if (!first || !last) return {};
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return {
    type: 'Feature',
    properties: { id: way.id, color, selected: selected ? 1 : 0 },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}
function lineFeature(way: OsmWay, coords: LonLat[], color: string, selected: boolean, width: number): object {
  return {
    type: 'Feature',
    properties: { id: way.id, color, selected: selected ? 1 : 0, width },
    geometry: { type: 'LineString', coordinates: coords },
  };
}
function nodeFeature(node: OsmNode, pointObj: boolean, color: string, selected: boolean): object {
  return {
    type: 'Feature',
    properties: { id: node.id, point: pointObj ? 1 : 0, color, selected: selected ? 1 : 0 },
    geometry: { type: 'Point', coordinates: [node.lon, node.lat] },
  };
}
function buildWorldFeatures() {
  const polys: object[] = [];
  const lines: object[] = [];
  for (const way of data.ways.values()) {
    if (isWayDeleted(way.id)) continue;
    const coords = wayCoords(way);
    if (coords.length < 2) continue;
    const geom = geomForWay(way);
    const color = colorForTags(geom, way.tags ?? {});
    const sel = isSelected('way', way.id);
    if (geom === 'area' && coords.length >= 3) {
      polys.push(polyFeature(way, coords, color, sel));
    } else {
      const hw = way.tags?.highway === 'motorway' || way.tags?.highway === 'trunk' || way.tags?.highway === 'primary' ? 4.2
        : way.tags?.highway === 'secondary' || way.tags?.highway === 'tertiary' ? 3.4
        : way.tags?.highway === 'residential' ? 2.8 : 2;
      lines.push(lineFeature(way, coords, color, sel, hw));
    }
  }
  const nodes: object[] = [];
  for (const node of data.nodes.values()) {
    if (isNodeDeleted(node.id)) continue;
    const preset = findMatchingPreset('point', node.tags ?? {});
    const pointObj = !!preset || Object.keys(node.tags ?? {}).length > 0;
    const color = preset ? preset.color : '#f8fafc';
    nodes.push(nodeFeature(node, pointObj, color, isSelected('node', node.id)));
  }
  return { polys, lines, nodes };
}
function setSourceData(id: string, fc: GeoJSON.FeatureCollection): void {
  const src = map.getSource(id) as GeoJSONSource | undefined;
  if (src) src.setData(fc);
}
let refreshPending = false;
let heavyRefreshAt = 0;
let heavyRefreshTimer: number | undefined;
function refreshWorld(): void {
  if (!map.getSource('poly-fill')) { refreshPending = true; return; }
  refreshPending = false;
  const { polys, lines, nodes } = buildWorldFeatures();
  setSourceData('poly-fill', featureCollection(polys));
  setSourceData('lines', featureCollection(lines));
  setSourceData('nodes', featureCollection(nodes));
  // Тяжёлые 3D-слои (зебры/светофоры, остановки, зимние объекты, заборы) пересобираем не чаще ~8 раз в секунду:
  // при перетаскивании узла линии и точки идут каждый кадр, а объёмные слои догоняют за ≤0.15 с.
  const now = performance.now();
  if (now - heavyRefreshAt >= 120) {
    heavyRefreshAt = now;
    refreshSignals();
  } else if (heavyRefreshTimer === undefined) {
    heavyRefreshTimer = window.setTimeout(() => {
      heavyRefreshTimer = undefined;
      heavyRefreshAt = performance.now();
      refreshSignals();
    }, 140);
  }
  refreshDraft();
  refreshAim();
}
/** Зебры, светофоры, знаки STOP/«уступите дорогу» и шахматка «лежачих полицейских» — слоями как в OSM Transit Editor. */
function refreshSignals(): void {
  const liveNodes = new Map<number, OsmNode>();
  for (const [id, node] of data.nodes) {
    if (!isNodeDeleted(id)) liveNodes.set(id, node);
  }
  const liveWays = new Map<number, OsmWay>();
  for (const [id, way] of data.ways) {
    if (!isWayDeleted(id)) liveWays.set(id, way);
  }
  const liveData: OsmData = { nodes: liveNodes, ways: liveWays, relations: data.relations };
  signalsLayer.setData(liveData);
  trafficLights3d.setLights(signalsLayer.getLights());
  xmas3d.setData(liveData);
  const platforms = collectPlatforms(liveData);
  stops3d.setData(liveData, platforms);
  barrierData = collectBarriers(liveData);
  // Остановки вещественны: навес (стенки/стойки), скамейка, урна, табло, фонарь и стоящие человечки — препятствия.
  barrierData.obstacles = collectStopObstacles(platforms, liveData).map((o) => {
    const [ax, az] = toPlanar(o.a[0], o.a[1]);
    const [bx, bz] = toPlanar(o.b[0], o.b[1]);
    return { ax, az, bx, bz, vaultable: o.vaultable };
  });
  rebuildBarrierIndex(barrierData);
  barriers3d.setBarriers(barrierData);
}
/**
 * Платформы остановок из данных OSM (как в проекте с маршрутами): ноды и площади
 * с public_transport=platform / railway=platform, а также одиночные bus_stop / tram_stop.
 * Для площадей берём центр координат. Слишком длинные списки ограничиваем.
 */
function collectPlatforms(live: OsmData): AmenityPlatform[] {
  const out: AmenityPlatform[] = [];
  const MAX_PLATFORMS = 90;
  const isPlatform = (tags: Record<string, string>): boolean =>
    tags.public_transport === 'platform' || tags.railway === 'platform'
    || tags.highway === 'bus_stop' || tags.railway === 'tram_stop';
  const nodesSorted = [...live.nodes.values()].sort((a, b) => a.id - b.id);
  for (const node of nodesSorted) {
    if (out.length >= MAX_PLATFORMS) break;
    if (!node.tags || !isPlatform(node.tags)) continue;
    out.push({ key: 'node:' + node.id, lon: node.lon, lat: node.lat, tags: node.tags });
  }
  const waysSorted = [...live.ways.values()].sort((a, b) => a.id - b.id);
  for (const way of waysSorted) {
    if (out.length >= MAX_PLATFORMS) break;
    const tags = way.tags ?? {};
    if (!(tags.public_transport === 'platform' || tags.railway === 'platform')) continue;
    let lon = 0, lat = 0, n = 0;
    for (const id of way.nodes) {
      const node = live.nodes.get(id);
      if (!node) continue;
      lon += node.lon; lat += node.lat; n++;
    }
    if (n === 0) continue;
    out.push({ key: 'way:' + way.id, lon: lon / n, lat: lat / n, tags });
  }
  return out;
}
function scheduleRefresh(): void {
  if (refreshPending) return;
  refreshPending = true;
  requestAnimationFrame(() => { refreshPending = false; refreshWorld(); });
}
function refreshDraft(): void {
  if (!map.getSource('draft')) return;
  const features: object[] = [];
  const pts = draftPoints.slice();
  if (drawGeom && drawGeom !== 'point' && pts.length > 0) {
    const all = pts.concat([[aimLon, aimLat]]);
    features.push({
      type: 'Feature',
      properties: { closed: drawGeom === 'area' ? 1 : 0 },
      geometry: { type: 'LineString', coordinates: all },
    });
    if (drawGeom === 'area' && all.length >= 3) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[...all, all[0]]] },
      });
    }
  }
  for (const pt of pts) {
    features.push({ type: 'Feature', properties: { draftPoint: 1 }, geometry: { type: 'Point', coordinates: pt } });
  }
  setSourceData('draft', featureCollection(features));
}
function refreshAim(): void {
  if (!map.getSource('aim')) return;
  setSourceData('aim', featureCollection([
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [aimLon, aimLat] } },
  ]));
}

// ── Инициализация слоёв после загрузки карты ─────────────────────────────────
map.on('load', () => {
  const empty = featureCollection([]);
  for (const id of ['poly-fill', 'lines', 'nodes', 'aim', 'draft']) {
    map.addSource(id, { type: 'geojson', data: empty });
  }
  map.addLayer({ id: 'poly-fill', type: 'fill', source: 'poly-fill',
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.3 } } as never);
  map.addLayer({ id: 'poly-outline', type: 'line', source: 'poly-fill',
    paint: { 'line-color': ['get', 'color'], 'line-width': 1.3, 'line-opacity': 0.85 } } as never);
  map.addLayer({ id: 'poly-selected', type: 'line', source: 'poly-fill',
    filter: ['==', ['get', 'selected'], 1] as never,
    paint: { 'line-color': '#ffffff', 'line-width': 3.6, 'line-opacity': 1 } } as never);
  map.addLayer({ id: 'lines-casing', type: 'line', source: 'lines',
    layout: { 'line-cap': 'round', 'line-join': 'round' } as never,
    paint: { 'line-color': '#0b1320', 'line-width': ['+', ['get', 'width'], 2.2] as never, 'line-opacity': 0.8 } } as never);
  map.addLayer({ id: 'lines', type: 'line', source: 'lines',
    layout: { 'line-cap': 'round', 'line-join': 'round' } as never,
    paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] as never, 'line-opacity': 0.95 } } as never);
  map.addLayer({ id: 'lines-selected', type: 'line', source: 'lines',
    filter: ['==', ['get', 'selected'], 1] as never,
    layout: { 'line-cap': 'round', 'line-join': 'round' } as never,
    paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 1 } } as never);
  map.addLayer({ id: 'nodes-vertices', type: 'circle', source: 'nodes',
    filter: ['==', ['get', 'point'], 0] as never,
    paint: { 'circle-radius': 2.8, 'circle-color': '#f8fafc', 'circle-opacity': 0.78, 'circle-stroke-color': '#0b1320', 'circle-stroke-width': 1 } } as never);
  map.addLayer({ id: 'nodes-objects', type: 'circle', source: 'nodes',
    filter: ['==', ['get', 'point'], 1] as never,
    paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#0b1320', 'circle-stroke-width': 2 } } as never);
  map.addLayer({ id: 'nodes-selected', type: 'circle', source: 'nodes',
    filter: ['==', ['get', 'selected'], 1] as never,
    paint: { 'circle-radius': 9, 'circle-color': 'rgba(255,255,255,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } } as never);
  map.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft',
    filter: ['==', ['geometry-type'], 'Polygon'] as never,
    paint: { 'fill-color': '#ffd84a', 'fill-opacity': 0.22 } } as never);
  map.addLayer({ id: 'draft-line', type: 'line', source: 'draft',
    filter: ['==', ['geometry-type'], 'LineString'] as never,
    paint: { 'line-color': '#ffd84a', 'line-width': 3.5, 'line-dasharray': [1.5, 1.2] } } as never);
  map.addLayer({ id: 'draft-points', type: 'circle', source: 'draft',
    filter: ['has', 'draftPoint'] as never,
    paint: { 'circle-radius': 5, 'circle-color': '#ffd84a', 'circle-stroke-color': '#0b1320', 'circle-stroke-width': 2 } } as never);
  map.addLayer({ id: 'aim-ring', type: 'circle', source: 'aim',
    paint: { 'circle-radius': 11, 'circle-color': 'rgba(77,181,255,0.18)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.2 } } as never);
  map.addLayer({ id: 'aim-dot', type: 'circle', source: 'aim',
    paint: { 'circle-radius': 3.5, 'circle-color': '#4db5ff', 'circle-stroke-color': '#0b1320', 'circle-stroke-width': 1.5 } } as never);
  signalsLayer.attach(map);
  signalsLayer.setCalmingVisible(true);
  map.addLayer(barriers3d as never);
  map.addLayer(xmas3d as never);
  map.addLayer(stops3d as never);
  map.addLayer(trafficLights3d as never);
  map.addLayer(characterLayer as never);
  refreshWorld();
  updateAimFromPointer();
  updateCamera();
  void ensureAreaAround(player.lon, player.lat);
  if (!hasSavedCharacter) openCharacterModal(true);
  updateSpeedButtons();
  renderHistory();
  renderSelectedPanel();
  setStatus('WASD — идти (от камеры) · ПКМ или перетаскивание по пустому месту — вращать камеру · Пробел — прыжок (держи — распрыг) · 1/2/3 — рисовать', false);
});

// ── Камера и прицел ──────────────────────────────────────────────────────────
/**
 * Камера смотрит в собственную сторону cam.yaw и вращается вокруг человечка (центр карты — точка
 * на CAM_AHEAD_M впереди него по направлению камеры). Человечек при этом не поворачивается:
 * он разворачивается только когда идёт. Зум колеса не трогаем — map.jumpTo его сохраняет.
 */
let lastCamKey = '';
function updateCamera(): void {
  // Если камера и игрок не менялись — не дёргаем map.jumpTo каждый кадр (это заметная экономия в покое).
  const camKey = cam.yaw.toFixed(3) + '|' + cam.pitch.toFixed(3) + '|' + player.lon.toFixed(7) + '|' + player.lat.toFixed(7);
  if (camKey === lastCamKey) return;
  lastCamKey = camKey;
  const rad = (cam.yaw * Math.PI) / 180;
  const centerLon = player.lon + (Math.sin(rad) * CAM_AHEAD_M) / metersPerLon(player.lat);
  const centerLat = player.lat + (Math.cos(rad) * CAM_AHEAD_M) / M_PER_LAT;
  map.jumpTo({ center: [centerLon, centerLat], bearing: cam.yaw, pitch: cam.pitch });
  coordsEl.textContent = player.lat.toFixed(6) + ', ' + player.lon.toFixed(6);
}

let urlSyncAt = 0;
let urlSyncKey = '';
/** Пишем координаты, углы камеры (yaw/pitch), направление героя и зум в адресную строку — без перезагрузки страницы. */
function syncUrlToAddressBar(force = false): void {
  const now = performance.now();
  if (!force && now - urlSyncAt < 350) return;
  const state: Record<string, string> = {
    lon: player.lon.toFixed(6),
    lat: player.lat.toFixed(6),
    yaw: cam.yaw.toFixed(1),
    pitch: cam.pitch.toFixed(1),
    heading: player.heading.toFixed(1),
    zoom: map.getZoom().toFixed(2),
  };
  const key = Object.values(state).join('|');
  if (key === urlSyncKey) return;
  urlSyncAt = now;
  urlSyncKey = key;
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(state)) url.searchParams.set(name, value);
  try {
    window.history.replaceState(null, '', url.toString());
  } catch { /* например, file:// или запрет history API — не критично */ }
}
let lastAimKey = '';
function updateAimFromPointer(): void {
  try {
    const ll = map.unproject([pointerPx.x, pointerPx.y]);
    let dx = ll.lng - player.lon;
    let dy = ll.lat - player.lat;
    let distM = Math.hypot(dx * metersPerLon(player.lat), dy * M_PER_LAT);
    if (distM > AIM_MAX_M) {
      const k = AIM_MAX_M / distM;
      dx *= k; dy *= k;
      distM = AIM_MAX_M;
    }
    aimLon = player.lon + dx;
    aimLat = player.lat + dy;
  } catch { /* ignore */ }
  // Пересылаем прицел в GeoJSON только когда он реально сдвинулся (раньше setData шёл каждый кадр).
  const aimKey = aimLon.toFixed(7) + ',' + aimLat.toFixed(7);
  if (aimKey === lastAimKey) return;
  lastAimKey = aimKey;
  refreshAim();
  if (grabbedNodeId !== null) moveGrabbedNodeToAim();
  if (drawGeom && drawGeom !== 'point') refreshDraft();
}

// ── Обратное геокодирование адреса ───────────────────────────────────────────
function nearestRoadName(): string {
  let bestDist = Infinity;
  let bestName = '';
  const latRad = (player.lat * Math.PI) / 180;
  const kx = 111320 * Math.cos(latRad);
  const ky = 110540;
  for (const way of data.ways.values()) {
    if (isWayDeleted(way.id) || !way.tags?.highway || !way.tags.name) continue;
    if (['footway', 'path', 'steps', 'cycleway', 'service', 'track'].includes(way.tags.highway)) continue;
    const coords = wayCoords(way);
    for (let i = 1; i < coords.length; i++) {
      const ax = (coords[i - 1][0] - player.lon) * kx;
      const ay = (coords[i - 1][1] - player.lat) * ky;
      const bx = (coords[i][0] - player.lon) * kx;
      const by = (coords[i][1] - player.lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      const d = Math.hypot(ax + dx * t, ay + dy * t);
      if (d < bestDist) { bestDist = d; bestName = way.tags.name; }
    }
  }
  return bestDist < 120 ? bestName : '';
}
async function updateAddress(force = false): Promise<void> {
  const now = Date.now();
  if (!force && lastGeocodePoint) {
    const moved = Math.hypot((player.lon - lastGeocodePoint[0]) * metersPerLon(player.lat), (player.lat - lastGeocodePoint[1]) * M_PER_LAT);
    if (moved < 25 && now - lastGeocodeAt < 60000) return;
    // На большой скорости (до 100 км/ч) не дёргаем Nominatim чаще раза в 1.5 с.
    if (now - lastGeocodeAt < 1500) return;
  }
  lastGeocodePoint = [player.lon, player.lat];
  lastGeocodeAt = now;
  const seq = ++geocodeSeq;
  const fallback = nearestRoadName();
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=ru&lat='
      + player.lat.toFixed(6) + '&lon=' + player.lon.toFixed(6);
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json() as { address?: Record<string, string>; display_name?: string };
    if (seq !== geocodeSeq) return;
    const a = json.address ?? {};
    const road = (a.road || a.pedestrian || a.footway || a.neighbourhood || '').trim();
    const house = (a.house_number || '').trim();
    const city = (a.city || a.town || a.village || a.county || '').trim();
    if (road) {
      addressEl.textContent = road + (house ? ', ' + house : '') + (city ? ' · ' + city : '');
    } else if (json.display_name) {
      addressEl.textContent = json.display_name.split(',').slice(0, 3).join(',');
    } else {
      addressEl.textContent = fallback || 'Адрес не определён';
    }
  } catch {
    if (seq !== geocodeSeq) return;
    const road = fallback || nearestRoadName();
    addressEl.textContent = road || 'Адрес недоступен';
  }
}

// ── Телепорт: город (точка place) или координаты + вспышка ──────────────────
interface TeleportPlace { lat: number; lon: number; label: string; }

/** Координаты из строки: «55.7963, 49.1064», «55.7963 49.1064», «geo:55.79,49.10». */
function parseTeleportCoords(raw: string): { lat: number; lon: number } | null {
  const s = raw.trim().replace(/^geo:/i, '').replace(/;/g, ' ').replace(/\s+/g, ' ');
  const match = s.match(/^([+-]?\d+(?:[.,]\d+)?)\s*[,\s]\s*([+-]?\d+(?:[.,]\d+)?)$/);
  if (!match) return null;
  const a = Number(match[1].replace(',', '.')), b = Number(match[2].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  // Обычно «широта, долгота»; если первое число явно не широта (|a| > 90) — меняем местами.
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lon: b };
  if (Math.abs(a) <= 180 && Math.abs(b) <= 90) return { lat: b, lon: a };
  return null;
}

/**
 * Поиск через Nominatim: сначала только населённые пункты (featureType=settlement — точка place:
 * city/town/village/hamlet…), если ничего не нашли — обычный поиск (адрес, достопримечательность).
 */
async function geocodeTeleport(query: string): Promise<TeleportPlace | null> {
  const fetchSearch = async (extra: string): Promise<Array<{ lat: string; lon: string; display_name?: string; name?: string }>> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 9000);
    try {
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&accept-language=ru'
        + '&q=' + encodeURIComponent(query) + extra;
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      return Array.isArray(json) ? json : [];
    } finally {
      window.clearTimeout(timer);
    }
  };
  let list = await fetchSearch('&featureType=settlement');
  if (list.length === 0) list = await fetchSearch('');
  if (list.length === 0) return null;
  const best = list[0];
  const lat = Number(best.lat), lon = Number(best.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const label = (best.name || (best.display_name ?? query).split(',')[0] || query).trim();
  return { lat, lon, label };
}

function setTeleportStatus(text: string, error = false): void {
  teleportStatusEl.textContent = text;
  teleportStatusEl.classList.toggle('error', error);
}
function openTeleportDialog(): void {
  if (teleporting) return;
  closeRing();
  setTeleportStatus('');
  teleportModalEl.classList.remove('hidden');
  window.setTimeout(() => { teleportInputEl.focus(); teleportInputEl.select(); }, 30);
}
function closeTeleportDialog(): void {
  teleportModalEl.classList.add('hidden');
  teleportGoBtn.disabled = false;
}
async function submitTeleport(): Promise<void> {
  if (teleporting || teleportGoBtn.disabled) return;
  const raw = teleportInputEl.value.trim();
  if (!raw) {
    setTeleportStatus('Введите город или координаты — например, «Казань» или «55.7963, 49.1064».', true);
    return;
  }
  const coords = parseTeleportCoords(raw);
  if (coords) {
    teleportModalEl.classList.add('hidden');
    startTeleport(coords.lon, coords.lat, coords.lat.toFixed(5) + ', ' + coords.lon.toFixed(5));
    return;
  }
  teleportGoBtn.disabled = true;
  setTeleportStatus('Ищем «' + raw + '»…');
  try {
    const place = await geocodeTeleport(raw);
    if (!place) {
      setTeleportStatus('Не нашли «' + raw + '». Проверьте название или введите координаты «55.7963, 49.1064».', true);
      return;
    }
    teleportModalEl.classList.add('hidden');
    startTeleport(place.lon, place.lat, place.label);
  } catch (error) {
    setTeleportStatus('Не удалось найти: ' + (error instanceof Error ? error.message : String(error)), true);
  } finally {
    teleportGoBtn.disabled = false;
  }
}

/** Перенос игрока со вспышкой: анимация вспышки стартует сразу, перенос — в её пике. */
function startTeleport(lon: number, lat: number, label: string): void {
  if (teleporting) return;
  teleporting = true;
  teleportModalEl.classList.add('hidden');
  closeRing();
  if (selection) clearSelection();
  cancelDraft(true);
  keys.clear();
  spaceHeld = false;
  teleportFlashEl.classList.remove('play');
  void teleportFlashEl.offsetWidth; // перезапуск CSS-анимации
  teleportFlashEl.classList.add('play');
  setStatus('🌀 Телепорт: ' + label + '…');
  window.setTimeout(() => {
    // Перенос в пике вспышки.
    vaultState = null;
    motion.z = 0; motion.vy = 0; motion.grounded = true; motion.chain = 0; motion.landAt = -1e9; motion.lastJumpAt = -1e9;
    player.vx = 0; player.vz = 0;
    player.lon = lon; player.lat = lat;
    lastLoadPoint = null;
    lastAddressMove = [player.lon, player.lat];
    lastGeocodePoint = null;
    updateCamera();
    updateAimFromPointer();
    void ensureAreaAround(player.lon, player.lat);
    void updateAddress(true);
    syncUrlToAddressBar(true);
  }, 270);
  window.setTimeout(() => {
    teleportFlashEl.classList.remove('play');
    teleporting = false;
    setStatus('🌀 Телепорт: ' + label);
  }, 1150);
}

// ── История ──────────────────────────────────────────────────────────────────
function pushHistory(label: string, undo: () => void, redo: () => void): void {
  historyEntries.splice(historyIndex);
  historyEntries.push({ label, undo, redo });
  historyIndex = historyEntries.length;
  if (historyEntries.length > 200) {
    historyEntries.splice(0, historyEntries.length - 200);
    historyIndex = historyEntries.length;
  }
  renderHistory();
}
function afterHistoryStep(): void {
  scheduleRefresh();
  renderSelectedPanel();
  renderHistory();
}
function undo(): void {
  if (historyIndex <= 0) return;
  historyIndex--;
  historyEntries[historyIndex].undo();
  afterHistoryStep();
  setStatus('Отменено: ' + historyEntries[historyIndex].label);
}
function redo(): void {
  if (historyIndex >= historyEntries.length) return;
  historyEntries[historyIndex].redo();
  historyIndex++;
  afterHistoryStep();
  setStatus('Повторено: ' + historyEntries[historyIndex - 1].label);
}
function jumpHistory(target: number): void {
  if (target < 0 || target > historyEntries.length) return;
  while (historyIndex > target) {
    historyIndex--;
    historyEntries[historyIndex].undo();
  }
  while (historyIndex < target) {
    historyEntries[historyIndex].redo();
    historyIndex++;
  }
  afterHistoryStep();
}
function renderHistory(): void {
  historyListEl.textContent = '';
  undoBtn.disabled = historyIndex <= 0;
  redoBtn.disabled = historyIndex >= historyEntries.length;
  if (historyEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = 'Пока пусто. Изменения появятся здесь.';
    historyListEl.appendChild(empty);
    return;
  }
  const start = Math.max(0, historyEntries.length - 80);
  for (let i = historyEntries.length - 1; i >= start; i--) {
    const entry = historyEntries[i];
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-item' + (i >= historyIndex ? ' done' : '') + (i === historyIndex - 1 ? ' current' : '');
    row.style.borderLeftColor = MARKER_COLORS[i % MARKER_COLORS.length];
    row.textContent = entry.label;
    row.title = 'Перейти к этому шагу истории';
    row.addEventListener('click', () => jumpHistory(i + 1));
    historyListEl.appendChild(row);
  }
}

// ── Свои пресеты и избранное на нижней панели ───────────────────────────────
const CUSTOM_PRESETS_KEY = 'osm-street-walker.custom-presets.v1';
const FAVORITES_KEY = 'osm-street-walker.favorites.v1';
const CUSTOM_COLORS = ['#ff7ad9', '#4db5ff', '#5be37f', '#ffd84a', '#b589ff', '#ffa63d', '#4be3e0', '#ff5d6c'];
const MAX_CUSTOM_PRESETS = 24;
const MAX_FAVORITES = 10;
const PRESET_EMOJIS = ['🧩', '⭐', '🚶', '🚦', '🛑', '🚧', '🧱', '🪵', '🌳', '🌲', '🌿', '🚪', '💡', '🪑', '🗑️', '🚌', '🏠', '🅿️', '⛲', '🦯', '📟', '❗'];

function loadCustomPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const out: Preset[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const src = item as Partial<Preset>;
      if (typeof src.id !== 'string' || !src.id.startsWith('custom:')) continue;
      if (typeof src.label !== 'string' || !src.label.trim()) continue;
      if (src.geom !== 'point' && src.geom !== 'line' && src.geom !== 'area') continue;
      const tags: Record<string, string> = {};
      if (src.tags && typeof src.tags === 'object') {
        for (const [key, value] of Object.entries(src.tags as Record<string, unknown>)) {
          if (key.trim() && (typeof value === 'string' || typeof value === 'number')) tags[key.trim()] = String(value);
        }
      }
      out.push({
        id: src.id, label: src.label.trim(),
        icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim().slice(0, 4) : '🧩',
        geom: src.geom, group: 'Мои пресеты',
        color: typeof src.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.color) ? src.color : CUSTOM_COLORS[out.length % CUSTOM_COLORS.length],
        tags, custom: true,
      });
      if (out.length >= MAX_CUSTOM_PRESETS) break;
    }
    return out;
  } catch { return []; }
}
function saveCustomPresets(): void {
  try { localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(customPresets)); } catch { /* ignore */ }
}
function loadFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === 'string').slice(0, MAX_FAVORITES) : [];
  } catch { return []; }
}
function saveFavoriteIds(): void {
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoritePresetIds)); } catch { /* ignore */ }
}

let customPresets: Preset[] = loadCustomPresets();
let favoritePresetIds: string[] = loadFavoriteIds().filter((id) => PRESET_BY_ID.has(id) || customPresets.some((p) => p.id === id));

/** Пресет по id: сначала среди своих, потом среди встроенных. */
function presetById(id: string | null | undefined): Preset | undefined {
  if (!id) return undefined;
  return customPresets.find((p) => p.id === id) ?? PRESET_BY_ID.get(id);
}
/** Все пресеты геометрии: свои (в начале) + встроенные. */
function presetsForGeomAll(geom: GeomKind): Preset[] {
  return [...customPresets.filter((p) => p.geom === geom), ...presetsForGeom(geom)];
}
function isFavoritePreset(id: string): boolean { return favoritePresetIds.includes(id); }
function toggleFavoritePreset(id: string): void {
  const preset = presetById(id);
  if (!preset) return;
  if (isFavoritePreset(id)) {
    favoritePresetIds = favoritePresetIds.filter((x) => x !== id);
    saveFavoriteIds();
    renderPresets();
    setStatus('Убрано с нижней панели: ' + preset.label);
    return;
  }
  if (favoritePresetIds.length >= MAX_FAVORITES) {
    setStatus('На панели уже максимум избранного (' + MAX_FAVORITES + '). Уберите лишнее: ПКМ по кнопке на панели или ☆ слева.', true);
    return;
  }
  favoritePresetIds = [...favoritePresetIds, id];
  saveFavoriteIds();
  renderPresets();
  setStatus('⭐ На нижней панели: ' + preset.icon + ' ' + preset.label);
}

/** Кнопки избранных пресетов на нижней панели (после скоростей, перед телепортом). */
function renderFavorites(): void {
  favBarEl.textContent = '';
  const has = favoritePresetIds.length > 0;
  favBarEl.classList.toggle('hidden', !has);
  favSepEl.classList.toggle('hidden', !has);
  for (const id of favoritePresetIds) {
    const preset = presetById(id);
    if (!preset) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'speed-btn fav-btn' + (activePresetId === id ? ' active' : '');
    btn.dataset.preset = id;
    btn.style.background = preset.color || 'var(--cyan)';
    btn.title = preset.icon + ' ' + preset.label + ' — ' + Object.entries(preset.tags).map(([k, v]) => k + '=' + v).join(', ')
      + ' · клик — выбрать для рисования, ПКМ — убрать с панели';
    btn.textContent = preset.icon;
    btn.addEventListener('click', () => choosePreset(id));
    btn.addEventListener('contextmenu', (event) => { event.preventDefault(); toggleFavoritePreset(id); });
    favBarEl.appendChild(btn);
  }
}

// ── Левый список типов ───────────────────────────────────────────────────────
function renderPresets(): void {
  presetListEl.textContent = '';
  const makeRow = (preset: Preset, colorIdx: number): void => {
    const row = document.createElement('div');
    row.className = 'preset-row';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-item' + (activePresetId === preset.id ? ' active' : '') + (drawGeom && drawGeom !== preset.geom ? ' dim' : '');
    btn.dataset.preset = preset.id;
    btn.style.setProperty('--c', preset.color || MARKER_COLORS[colorIdx % MARKER_COLORS.length]);
    btn.title = preset.label + ' · ' + Object.entries(preset.tags).map(([k, v]) => k + '=' + v).join(', ');
    const icon = document.createElement('span');
    icon.className = 'p-icon';
    icon.textContent = preset.icon;
    const text = document.createElement('span');
    text.textContent = preset.label;
    btn.append(icon, text);
    btn.addEventListener('click', () => choosePreset(preset.id));
    const tools = document.createElement('div');
    tools.className = 'preset-tools';
    const fav = isFavoritePreset(preset.id);
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'preset-tool star' + (fav ? ' on' : '');
    star.textContent = fav ? '★' : '☆';
    star.title = fav ? 'Убрать с нижней панели' : 'На нижнюю панель (в избранное)';
    star.addEventListener('click', (event) => { event.stopPropagation(); toggleFavoritePreset(preset.id); });
    tools.appendChild(star);
    if (preset.custom) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'preset-tool';
      edit.textContent = '✎';
      edit.title = 'Изменить свой пресет';
      edit.addEventListener('click', (event) => { event.stopPropagation(); openPresetModal(preset.id); });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'preset-tool del';
      del.textContent = '×';
      del.title = 'Удалить свой пресет';
      del.addEventListener('click', (event) => { event.stopPropagation(); deleteCustomPreset(preset.id); });
      tools.append(edit, del);
    }
    row.append(btn, tools);
    presetListEl.appendChild(row);
  };
  if (customPresets.length > 0) {
    const head = document.createElement('div');
    head.className = 'preset-group';
    head.textContent = 'Мои пресеты';
    head.style.color = 'var(--pink)';
    presetListEl.appendChild(head);
    customPresets.forEach((preset) => makeRow(preset, 0));
  }
  const groups: Array<[GeomKind, string]> = [['point', 'Точки'], ['line', 'Линии'], ['area', 'Площади']];
  for (const [geom, title] of groups) {
    const head = document.createElement('div');
    head.className = 'preset-group';
    head.textContent = title + (drawGeom === geom ? ' · выбран' : '');
    head.style.color = geom === 'point' ? 'var(--yellow)' : geom === 'line' ? 'var(--blue)' : 'var(--green)';
    presetListEl.appendChild(head);
    for (const preset of presetsForGeom(geom)) makeRow(preset, PRESETS.indexOf(preset));
  }
  renderFavorites();
}

// ── Окно «Свой пресет»: название, иконка, геометрия, теги ────────────────────
let editingPresetId: string | null = null;
let editingPresetGeom: GeomKind = 'point';
let editingPresetTags: Array<{ key: string; value: string }> = [];

function setPresetStatus(text: string, error = false): void {
  presetStatusEl.textContent = text;
  presetStatusEl.classList.toggle('error', error);
}
function renderPresetEmojiRow(): void {
  presetEmojiRowEl.textContent = '';
  for (const emoji of PRESET_EMOJIS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset-emoji-btn';
    b.textContent = emoji;
    b.title = 'Иконка ' + emoji;
    b.addEventListener('click', () => { presetIconEl.value = emoji; });
    presetEmojiRowEl.appendChild(b);
  }
}
function renderPresetGeomButtons(): void {
  for (const b of Array.from(presetGeomRowEl.querySelectorAll<HTMLButtonElement>('button'))) {
    b.classList.toggle('active', b.dataset.geom === editingPresetGeom);
  }
}
function renderPresetTagRows(): void {
  presetTagsEl.textContent = '';
  editingPresetTags.forEach((row, index) => {
    const line = document.createElement('div');
    line.className = 'tag-line';
    const k = document.createElement('input');
    k.className = 'tag-k';
    k.placeholder = 'ключ';
    k.value = row.key;
    k.setAttribute('list', 'preset-key-hints');
    k.addEventListener('input', () => { editingPresetTags[index].key = k.value; });
    const v = document.createElement('input');
    v.className = 'tag-v';
    v.placeholder = 'значение';
    v.value = row.value;
    v.addEventListener('input', () => { editingPresetTags[index].value = v.value; });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'tag-remove';
    del.textContent = '×';
    del.title = 'Убрать тег';
    del.addEventListener('click', () => { editingPresetTags.splice(index, 1); renderPresetTagRows(); });
    line.append(k, v, del);
    presetTagsEl.appendChild(line);
  });
  // Подсказки ключей тегов (из всех пресетов и частых тегов).
  let hints = document.getElementById('preset-key-hints') as HTMLDataListElement | null;
  if (!hints) {
    hints = document.createElement('datalist');
    hints.id = 'preset-key-hints';
    document.body.appendChild(hints);
  }
  hints.textContent = '';
  const keys = new Set<string>(['name', 'surface', 'lit', 'material', 'height', 'tactile_paving', 'shelter', 'bench', 'bin']);
  for (const pr of [...customPresets, ...PRESETS]) for (const key of Object.keys(pr.tags)) keys.add(key);
  for (const key of keys) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.label = labelForKey(key);
    hints.appendChild(opt);
  }
}
function openPresetModal(editId: string | null = null, prefill?: { label?: string; icon?: string; geom?: GeomKind; tags?: Record<string, string> }): void {
  if (teleporting) return;
  closeRing();
  editingPresetId = editId;
  const existing = editId ? customPresets.find((p) => p.id === editId) ?? null : null;
  const src: { label?: string; icon?: string; geom?: GeomKind; tags?: Record<string, string> } = existing ?? prefill ?? {};
  presetTitleEl.textContent = existing ? 'Изменить свой пресет' : 'Свой пресет';
  presetNameEl.value = src.label ?? '';
  presetIconEl.value = src.icon ?? '🧩';
  editingPresetGeom = src.geom ?? drawGeom ?? 'point';
  editingPresetTags = Object.entries(src.tags ?? {}).map(([key, value]) => ({ key, value }));
  if (editingPresetTags.length === 0) editingPresetTags = [{ key: '', value: '' }];
  presetDeleteBtn.classList.toggle('hidden', !existing);
  presetFromSelectionBtn.style.display = selection ? '' : 'none';
  setPresetStatus('');
  renderPresetEmojiRow();
  renderPresetGeomButtons();
  renderPresetTagRows();
  presetModalEl.classList.remove('hidden');
  window.setTimeout(() => { presetNameEl.focus(); presetNameEl.select(); }, 30);
}
function closePresetModal(): void {
  presetModalEl.classList.add('hidden');
}
function fillPresetTagsFromSelection(): void {
  if (!selection) { setPresetStatus('Ничего не выбрано на карте', true); return; }
  const tags = selectedTags();
  editingPresetTags = Object.entries(tags).map(([key, value]) => ({ key, value }));
  if (editingPresetTags.length === 0) editingPresetTags = [{ key: '', value: '' }];
  editingPresetGeom = selection.geom;
  renderPresetGeomButtons();
  renderPresetTagRows();
  setPresetStatus('Теги взяты с выбранного объекта');
}
function savePresetFromModal(): void {
  const label = presetNameEl.value.trim();
  if (!label) { setPresetStatus('Введите название пресета', true); presetNameEl.focus(); return; }
  const tags: Record<string, string> = {};
  for (const row of editingPresetTags) {
    const key = row.key.trim();
    if (!key) continue;
    tags[key] = row.value.trim();
  }
  if (Object.keys(tags).length === 0) { setPresetStatus('Добавьте хотя бы один тег (ключ и значение)', true); return; }
  const icon = (presetIconEl.value.trim() || '🧩').slice(0, 4);
  if (editingPresetId) {
    const idx = customPresets.findIndex((p) => p.id === editingPresetId);
    if (idx < 0) { closePresetModal(); return; }
    const updated: Preset = { ...customPresets[idx], label, icon, geom: editingPresetGeom, tags };
    customPresets = customPresets.map((p, i) => (i === idx ? updated : p));
    saveCustomPresets();
    closePresetModal();
    if (activePresetId === updated.id) choosePreset(updated.id);
    else { renderPresets(); setStatus('Пресет обновлён: ' + icon + ' ' + label); }
    return;
  }
  if (customPresets.length >= MAX_CUSTOM_PRESETS) { setPresetStatus('Достигнут лимит своих пресетов (' + MAX_CUSTOM_PRESETS + ')', true); return; }
  const id = 'custom:' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  const preset: Preset = {
    id, label, icon, geom: editingPresetGeom, group: 'Мои пресеты',
    color: CUSTOM_COLORS[customPresets.length % CUSTOM_COLORS.length], tags, custom: true,
  };
  customPresets = [...customPresets, preset];
  saveCustomPresets();
  closePresetModal();
  choosePreset(id);
  setStatus('Свой пресет сохранён и выбран: ' + icon + ' ' + label + ' · ☆ слева — закрепить на нижней панели');
}
function deleteCustomPreset(id: string): void {
  const preset = customPresets.find((p) => p.id === id);
  if (!preset) return;
  customPresets = customPresets.filter((p) => p.id !== id);
  favoritePresetIds = favoritePresetIds.filter((x) => x !== id);
  saveCustomPresets();
  saveFavoriteIds();
  if (activePresetId === id) {
    activePresetId = null;
    if (drawGeom) setDrawGeom(drawGeom); else renderPresets();
  } else {
    renderPresets();
  }
  setStatus('Свой пресет удалён: ' + preset.label);
}

function syncGeomButtons(): void {
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.geom-tab'))) {
    btn.classList.toggle('active', btn.dataset.geom === drawGeom);
  }
  const moveBtn = $id<HTMLButtonElement>('tool-move');
  if (moveBtn) moveBtn.classList.toggle('active', grabbedNodeId !== null);
}
function choosePreset(id: string): void {
  const preset = presetById(id);
  if (!preset) return;
  closeRing();
  cancelDraft(true);
  activePresetId = id;
  drawGeom = preset.geom;
  syncGeomButtons();
  renderPresets();
  setStatus(preset.icon + ' ' + preset.label + ': ' + (preset.geom === 'point'
    ? 'кликните по земле или нажмите пробел — поставить точку'
    : 'кликните/пробел — добавить вершину, Enter или двойной клик — закончить, Esc — отмена'));
}
function setDrawGeom(geom: GeomKind | null): void {
  closeRing();
  cancelDraft(true);
  drawGeom = geom;
  if (activePresetId) {
    const preset = presetById(activePresetId);
    if (!preset || preset.geom !== geom) activePresetId = null;
  }
  syncGeomButtons();
  renderPresets();
  if (!geom) return;
  if (activePresetId) {
    const preset = presetById(activePresetId)!;
    setStatus('Режим: ' + preset.label + '. ' + (geom === 'point'
      ? 'Кликните по земле или нажмите пробел — поставить точку'
      : 'Кликайте/пробел — вершины, Enter или двойной клик — закончить, Esc — отмена'));
  } else {
    setStatus(geom === 'point' ? 'Выберите тип точки слева' : geom === 'line' ? 'Выберите тип линии слева' : 'Выберите тип площади слева');
  }
}

// ── Выбранный объект: табличка тегов слева ───────────────────────────────────
function renderSelectedPanel(): void {
  if (!selection) {
    selectedBoxEl.classList.add('hidden');
    selectedTagsEl.textContent = '';
    return;
  }
  const tags = selectedTags();
  const geom = selection.geom;
  const preset = findMatchingPreset(geom, tags);
  selectedBoxEl.classList.remove('hidden');
  selectedKindEl.textContent = selection.kind === 'node'
    ? 'точка #' + selection.id
    : (geom === 'area' ? 'площадь' : 'линия') + ' #' + selection.id;
  selectedTagsEl.textContent = '';
  const entries = Object.entries(tags);
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tag-empty';
    empty.textContent = preset ? preset.label : 'Без тегов — выберите тип в ромашке или пресет слева';
    selectedTagsEl.appendChild(empty);
  }
  for (const [key, value] of entries) {
    const line = document.createElement('div');
    line.className = 'tag-line';
    const k = document.createElement('input');
    k.className = 'tag-k';
    k.value = key;
    k.title = 'Ключ тега';
    k.addEventListener('change', () => {
      const newKey = k.value.trim();
      if (!newKey || newKey === key) { k.value = key; return; }
      renameSelectedTag(key, newKey);
    });
    const v = document.createElement('input');
    v.className = 'tag-v';
    v.value = value;
    v.title = 'Значение тега';
    v.addEventListener('change', () => setSelectedTagValue(key, v.value.trim(), 'тег ' + key + '=' + v.value.trim()));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'tag-remove';
    del.textContent = '×';
    del.title = 'Удалить тег';
    del.addEventListener('click', () => removeSelectedTag(key));
    line.append(k, v, del);
    selectedTagsEl.appendChild(line);
  }
  // Добавить тег вручную: ключ + значение, с подсказками популярных тегов и их значений.
  const addLine = document.createElement('div');
  addLine.className = 'tag-line tag-new';
  const kIn = document.createElement('input');
  kIn.className = 'tag-k';
  kIn.placeholder = 'ключ';
  kIn.title = 'Новый тег: ключ (например, tactile_paving)';
  kIn.setAttribute('list', 'tag-key-hints');
  const vIn = document.createElement('input');
  vIn.className = 'tag-v';
  vIn.placeholder = 'значение';
  vIn.title = 'Новый тег: значение';
  vIn.setAttribute('list', 'tag-value-hints');
  const keyHints = document.createElement('datalist');
  keyHints.id = 'tag-key-hints';
  for (const hint of addableTagsFor(geom, tags)) {
    const opt = document.createElement('option');
    opt.value = hint.key;
    opt.label = hint.label;
    keyHints.appendChild(opt);
  }
  const valHints = document.createElement('datalist');
  valHints.id = 'tag-value-hints';
  const fillValHints = (): void => {
    valHints.textContent = '';
    const key = kIn.value.trim();
    if (!key) return;
    for (const entry of tagValuesFor(geom, key, '')) {
      const opt = document.createElement('option');
      opt.value = entry.value;
      opt.label = entry.label;
      valHints.appendChild(opt);
    }
  };
  kIn.addEventListener('input', fillValHints);
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'tag-add-btn';
  addBtn.textContent = '+';
  addBtn.title = 'Добавить тег';
  const commitAdd = (): void => {
    const key = kIn.value.trim();
    if (!key) { kIn.focus(); return; }
    const value = vIn.value.trim();
    mutateSelectedTags('добавлен тег ' + key + (value ? ' = ' + value : ''), (t) => { t[key] = value; });
  };
  addBtn.addEventListener('click', commitAdd);
  vIn.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); commitAdd(); } });
  addLine.append(kIn, vIn, addBtn);
  selectedTagsEl.append(addLine, keyHints, valHints);
}
function mutateSelectedTags(historyLabel: string, mutate: (tags: Record<string, string>) => void): void {
  const obj = selectedNode() ?? selectedWay();
  if (!obj) return;
  const before = { ...obj.tags };
  const after = { ...before };
  mutate(after);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const apply = (tags: Record<string, string>) => {
    const cur = selectedNode() ?? selectedWay();
    if (!cur) return;
    cur.tags = { ...tags };
    if (selection!.kind === 'node') { if (cur.id > 0) dirtyNodes.add(cur.id); }
    else if (cur.id > 0) dirtyWays.add(cur.id);
    scheduleRefresh();
    renderSelectedPanel();
    renderRing();
  };
  apply(after);
  pushHistory(historyLabel, () => apply(before), () => apply(after));
}
function setSelectedTagValue(key: string, value: string, label: string): void {
  mutateSelectedTags(label, (tags) => {
    if (value) tags[key] = value; else delete tags[key];
  });
}
function removeSelectedTag(key: string): void {
  mutateSelectedTags('удалён тег ' + key, (tags) => { delete tags[key]; });
  closeRing();
  renderRing();
}
function renameSelectedTag(oldKey: string, newKey: string): void {
  mutateSelectedTags('тег ' + oldKey + ' → ' + newKey, (tags) => {
    if (oldKey in tags) { tags[newKey] = tags[oldKey]; delete tags[oldKey]; }
  });
}
function applyPresetToSelected(preset: Preset): void {
  mutateSelectedTags('тип: ' + preset.label, (tags) => {
    const keepName: Record<string, string> = {};
    for (const [k, v] of Object.entries(tags)) if (k === 'name' || k.startsWith('name:')) keepName[k] = v;
    for (const k of Object.keys(tags)) delete tags[k];
    Object.assign(tags, preset.tags, keepName);
  });
}

// ── Кольцевое меню ───────────────────────────────────────────────────────────
type RingView = 'root' | 'presets' | 'values' | 'addtag';
interface RingState {
  center: { x: number; y: number };
  view: RingView;
  valueKey?: string;
  cameFromRoot?: boolean;
  /** Куда вернуться из списка значений: в корень к тегам или к списку «Добавить тег». */
  returnTo?: 'root' | 'addtag';
  /** Страница длинного списка (пресеты, значения, теги): на одной ромашке не больше 8 лепестков. */
  page?: number;
}
/** Пунктов на странице ромашки: 6 + до 2 лепестков-переключателей = максимум 8 лепестков. */
const RING_PAGE_SIZE = 6;
let ringState: RingState | null = null;

function hideRingInfo(): void { ringInfoEl.classList.add('hidden'); }
function closeRing(): void {
  ringState = null;
  ringMenuEl.classList.add('hidden');
  ringMenuEl.textContent = '';
  hideRingInfo();
}
function openRingScreenAt(x: number, y: number, view: RingView, valueKey?: string, cameFromRoot = false): void {
  if (!selection) return;
  ringState = { center: { x, y }, view, ...(valueKey ? { valueKey } : {}), cameFromRoot, page: 0 };
  renderRing();
}
function openRingForSelection(clientX: number, clientY: number): void {
  if (!selection) return;
  const tags = selectedTags();
  const anchor = selection.kind === 'node'
    ? liveNodePoint(selection.id)
    : (() => { const w = selectedWay(); if (!w) return null; const c = wayCoords(w); return c[Math.floor(c.length / 2)] ?? null; })();
  const pt = anchor ? map.project(anchor) : { x: clientX, y: clientY };
  const x = Math.max(60, Math.min(window.innerWidth - 60, pt.x));
  const y = Math.max(60, Math.min(window.innerHeight - 60, pt.y));
  const hasType = Object.keys(tags).length > 0;
  openRingScreenAt(x, y, hasType ? 'root' : 'presets', undefined, !hasType);
}
function showRingInfo(item: { label: string; details: string[] }): void {
  ringInfoEl.textContent = '';
  const b = document.createElement('b');
  b.textContent = item.label;
  ringInfoEl.appendChild(b);
  for (const line of item.details) {
    const code = document.createElement('code');
    code.textContent = line;
    ringInfoEl.appendChild(code);
  }
  ringInfoEl.classList.remove('hidden');
  if (!ringState) return;
  const cx = ringState.center.x;
  const cy = ringState.center.y;
  const width = 230;
  const x = cx > window.innerWidth / 2 ? Math.max(8, cx - 150 - width) : Math.min(window.innerWidth - width - 8, cx + 150);
  ringInfoEl.style.left = Math.max(8, x) + 'px';
  ringInfoEl.style.top = Math.max(8, Math.min(window.innerHeight - 100, cy - 34)) + 'px';
}
function renderRing(): void {
  if (!ringState || !selection) { closeRing(); return; }
  const { center, view } = ringState;
  ringMenuEl.textContent = '';
  ringMenuEl.classList.remove('hidden');
  ringMenuEl.style.left = center.x + 'px';
  ringMenuEl.style.top = center.y + 'px';
  const geom = selection.geom;
  const tags = selectedTags();
  interface Item { icon: string; text?: string; label: string; details: string[]; color: string; action: () => void; extraClass?: string; }
  const items: Item[] = [];
  const go = (next: RingState): void => {
    ringState = next;
    renderRing();
  };
  const pageText = (page: number, pageCount: number): string => 'ещё ' + (page + 2) + '/' + pageCount;
  const backItem = (label: string, action: () => void): Item => ({
    icon: '↩', text: 'назад', label, details: ['Вернуться назад'], color: '#4db5ff', extraClass: 'back', action,
  });
  const prevItem = (label: string, action: () => void): Item => ({
    icon: '◀', text: 'назад', label, details: ['Предыдущая страница'], color: '#4db5ff', extraClass: 'back', action,
  });
  const nextItem = (label: string, page: number, pageCount: number, action: () => void): Item => ({
    icon: '▶', text: pageText(page, pageCount), label, details: ['Следующая страница (' + (page + 2) + ' из ' + pageCount + ')'], color: '#4be3e0', extraClass: 'pager', action,
  });
  /** Короткая подпись на лепестке значения: русское название, если помещается, иначе само значение. */
  const valueText = (label: string, value: string): string | undefined => {
    if (label.length <= 10) return label;
    if (value.length <= 7) return value;
    return undefined;
  };

  if (view === 'presets') {
    const presets = presetsForGeomAll(geom);
    const pageCount = Math.max(1, Math.ceil(presets.length / RING_PAGE_SIZE));
    const page = Math.min(pageCount - 1, Math.max(0, ringState.page ?? 0));
    const cameFromRoot = !!ringState.cameFromRoot;
    const needBack = cameFromRoot || Object.keys(tags).length > 0;
    const slice = presets.slice(page * RING_PAGE_SIZE, page * RING_PAGE_SIZE + RING_PAGE_SIZE);
    slice.forEach((preset, i) => {
      items.push({
        icon: preset.icon,
        text: undefined,
        label: preset.label + (pageCount > 1 ? ' · типы ' + (page + 1) + '/' + pageCount : ''),
        details: Object.entries(preset.tags).map(([k, v]) => k + ' = ' + v),
        color: MARKER_COLORS[(i + page * RING_PAGE_SIZE) % MARKER_COLORS.length],
        action: () => {
          applyPresetToSelected(preset);
          const tagsNow = selectedTags();
          go({ center, view: Object.keys(tagsNow).length > 0 ? 'root' : 'presets', cameFromRoot: false, page: 0 });
        },
      });
    });
    if (page > 0) {
      items.push(prevItem('Предыдущие типы', () => go({ center, view: 'presets', cameFromRoot, page: page - 1 })));
    } else if (needBack) {
      items.push(backItem('Назад к тегам', () => go({ center, view: 'root', cameFromRoot: false, page: 0 })));
    }
    if (page < pageCount - 1) {
      items.push(nextItem('Ещё типы', page, pageCount, () => go({ center, view: 'presets', cameFromRoot, page: page + 1 })));
    }
  } else if (view === 'root') {
    const all = Object.entries(tags);
    // В корне ещё два служебных лепестка («Добавить тег» и «Сменить тип»), поэтому при 7+ тегах — по 4 на страницу.
    const perPage = all.length > 6 ? 4 : RING_PAGE_SIZE;
    const pageCount = Math.max(1, Math.ceil(all.length / perPage));
    const page = Math.min(pageCount - 1, Math.max(0, ringState.page ?? 0));
    const slice = all.slice(page * perPage, page * perPage + perPage);
    slice.forEach(([key, value], i) => {
      items.push({
        icon: iconForTagKey(key),
        text: value.length <= 8 ? value : undefined,
        // В превью — человекочитаемое название тега, ниже — key = value.
        label: labelForKey(key) + ' — ' + describeTag(key, value),
        details: [key + ' = ' + value],
        color: MARKER_COLORS[(i + page * perPage + 1) % MARKER_COLORS.length],
        action: () => go({ center, view: 'values', valueKey: key, returnTo: 'root', page: 0 }),
      });
    });
    if (page > 0) items.push(prevItem('Предыдущие теги', () => go({ center, view: 'root', page: page - 1 })));
    if (page < pageCount - 1) items.push(nextItem('Ещё теги', page, pageCount, () => go({ center, view: 'root', page: page + 1 })));
    items.push({
      icon: '➕', text: 'тег', label: 'Добавить тег', details: ['Выбрать тег, которого ещё нет на объекте', 'например: тактильное покрытие, навес, скамейка'],
      color: '#5be37f', extraClass: 'add-tag',
      action: () => go({ center, view: 'addtag', page: 0 }),
    });
    items.push({
      icon: '⟳', label: 'Сменить тип', details: ['Выбрать другой пресет объекта'], color: 'var(--orange)', extraClass: 'change-type',
      action: () => go({ center, view: 'presets', cameFromRoot: true, page: 0 }),
    });
  } else if (view === 'addtag') {
    const list = addableTagsFor(geom, tags);
    // Плюс теги из своих пресетов этой геометрии, которых ещё нет на объекте.
    const knownKeys = new Set(list.map((t) => t.key));
    for (const cp of customPresets) {
      if (cp.geom !== geom) continue;
      for (const key of Object.keys(cp.tags)) {
        if (key in tags || knownKeys.has(key)) continue;
        knownKeys.add(key);
        list.push({ key, label: labelForKey(key), icon: iconForTagKey(key) });
      }
    }
    const perPage = list.length > 6 ? 5 : RING_PAGE_SIZE;
    const pageCount = Math.max(1, Math.ceil(list.length / perPage));
    const page = Math.min(pageCount - 1, Math.max(0, ringState.page ?? 0));
    const slice = list.slice(page * perPage, page * perPage + perPage);
    slice.forEach((t, i) => {
      items.push({
        icon: t.icon,
        text: t.key.length <= 9 ? t.key : undefined,
        label: t.label + ' (' + t.key + ')',
        details: ['Добавить тег ' + t.key + ' и выбрать значение'],
        color: MARKER_COLORS[(i + page * perPage) % MARKER_COLORS.length],
        action: () => go({ center, view: 'values', valueKey: t.key, returnTo: 'addtag', page: 0 }),
      });
    });
    if (page > 0) {
      items.push(prevItem('Предыдущие теги', () => go({ center, view: 'addtag', page: page - 1 })));
    } else {
      items.push(backItem('Назад к тегам', () => go({ center, view: 'root', page: 0 })));
    }
    if (page < pageCount - 1) {
      items.push(nextItem('Ещё теги для добавления', page, pageCount, () => go({ center, view: 'addtag', page: page + 1 })));
    }
  } else if (view === 'values' && ringState.valueKey) {
    const key = ringState.valueKey;
    const current = tags[key] ?? '';
    const values = tagValuesFor(geom, key, current);
    // Плюс лепесток «своё значение» (✏️) — поэтому при 6+ значениях по 5 на страницу.
    const perPage = values.length > 5 ? 5 : RING_PAGE_SIZE;
    const pageCount = Math.max(1, Math.ceil(values.length / perPage));
    const page = Math.min(pageCount - 1, Math.max(0, ringState.page ?? 0));
    const slice = values.slice(page * perPage, page * perPage + perPage);
    const returnTo = ringState.returnTo === 'addtag' ? 'addtag' : 'root';
    slice.forEach((entry, i) => {
      items.push({
        icon: iconForTagValue(key, entry.value),
        text: valueText(entry.label, entry.value),
        label: entry.label + ' · ' + key + ' = ' + entry.value,
        details: [key + ' = ' + entry.value],
        color: MARKER_COLORS[(i + page * perPage) % MARKER_COLORS.length],
        action: () => {
          setSelectedTagValue(key, entry.value, key + ' = ' + entry.value);
          go({ center, view: 'root', page: 0 });
        },
      });
    });
    // «Своё значение» — для тегов со свободным значением (название, номер, оператор и т.п.).
    items.push({
      icon: '✏️', text: 'своё', label: 'Ввести своё значение', details: [key + ' = …', 'Для свободных тегов: название, номер, оператор и др.'],
      color: '#ffa63d', extraClass: 'custom-value',
      action: () => {
        const entered = window.prompt('Значение тега ' + key + ' (' + labelForKey(key) + '):', current);
        if (entered === null) return;
        const value = entered.trim();
        if (!value) return;
        setSelectedTagValue(key, value, key + ' = ' + value);
        go({ center, view: 'root', page: 0 });
      },
    });
    if (page > 0) {
      items.push(prevItem('Предыдущие значения', () => go({ center, view: 'values', valueKey: key, returnTo, page: page - 1 })));
    } else if (returnTo === 'addtag') {
      items.push(backItem('Назад к списку тегов', () => go({ center, view: 'addtag', page: 0 })));
    } else {
      items.push(backItem('Назад к тегам', () => go({ center, view: 'root', page: 0 })));
    }
    if (page < pageCount - 1) {
      items.push(nextItem('Ещё значения', page, pageCount, () => go({ center, view: 'values', valueKey: key, returnTo, page: page + 1 })));
    }
  }
  const centerDot = document.createElement('div');
  centerDot.className = 'ring-center';
  ringMenuEl.appendChild(centerDot);
  const n = items.length;
  // Не больше 8 лепестков: при n<=6 радиус 88, при 7–8 — 106, соседние лепестки не перекрываются.
  const radius = n <= 4 ? 72 : n <= 6 ? 88 : 106;
  items.forEach((item, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / Math.max(1, n);
    const bx = Math.round(Math.cos(angle) * radius);
    const by = Math.round(Math.sin(angle) * radius);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ring-petal' + (item.extraClass ? ' ' + item.extraClass : '');
    btn.style.left = bx + 'px';
    btn.style.top = by + 'px';
    btn.style.setProperty('--c', item.color);
    btn.title = item.label;
    const ic = document.createElement('span');
    ic.textContent = item.icon;
    btn.appendChild(ic);
    if (item.text) {
      const tx = document.createElement('span');
      tx.className = 'petal-text';
      tx.textContent = item.text;
      btn.appendChild(tx);
    }
    btn.addEventListener('mouseenter', () => showRingInfo({ label: item.label, details: item.details }));
    btn.addEventListener('mouseleave', hideRingInfo);
    btn.addEventListener('click', (event) => { event.stopPropagation(); item.action(); });
    ringMenuEl.appendChild(btn);
  });
  hideRingInfo();
}

// ── Выделение и попадания по карте ───────────────────────────────────────────
function selectObject(kind: SelKind, id: number, openRing = true, clientX?: number, clientY?: number): void {
  if (kind === 'node') {
    const node = data.nodes.get(id);
    if (!node || isNodeDeleted(id)) return;
    selection = { kind, id, geom: geomForNode(node) };
  } else {
    const way = data.ways.get(id);
    if (!way || isWayDeleted(id)) return;
    selection = { kind, id, geom: geomForWay(way) };
  }
  drawGeom = null;
  cancelDraft(true);
  syncGeomButtons();
  renderPresets();
  renderSelectedPanel();
  scheduleRefresh();
  if (openRing) {
    const pt = clientX !== undefined && clientY !== undefined ? { x: clientX, y: clientY } : null;
    if (pt) openRingForSelection(pt.x, pt.y);
    else {
      const objPt = selection.kind === 'node' ? liveNodePoint(selection.id) : (() => { const w = selectedWay(); const c = w ? wayCoords(w) : []; return c[0] ?? null; })();
      const p = objPt ? map.project(objPt) : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      openRingScreenAt(p.x, p.y, Object.keys(selectedTags()).length > 0 ? 'root' : 'presets');
    }
  } else closeRing();
}
function clearSelection(): void {
  selection = null;
  closeRing();
  renderSelectedPanel();
  scheduleRefresh();
}
function nearestNodeAtScreen(x: number, y: number, maxPx: number): OsmNode | null {
  const box: [[number, number], [number, number]] = [[x - maxPx, y - maxPx], [x + maxPx, y + maxPx]];
  const feats = map.queryRenderedFeatures(box, { layers: ['nodes-vertices', 'nodes-objects'] });
  let best: OsmNode | null = null;
  let bestD = maxPx;
  for (const f of feats) {
    const id = Number((f.properties as { id?: number } | null)?.id);
    if (!Number.isFinite(id)) continue;
    const node = data.nodes.get(id);
    if (!node || isNodeDeleted(id)) continue;
    const p = map.project([node.lon, node.lat]);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bestD) { bestD = d; best = node; }
  }
  return best;
}
function nearestNodeToAim(maxMeters: number): OsmNode | null {
  let best: OsmNode | null = null;
  let bestDist = maxMeters;
  for (const node of data.nodes.values()) {
    if (isNodeDeleted(node.id)) continue;
    const d = Math.hypot((node.lon - aimLon) * metersPerLon(player.lat), (node.lat - aimLat) * M_PER_LAT);
    if (d < bestDist) { bestDist = d; best = node; }
  }
  return best;
}
function wayAtScreen(x: number, y: number): { id: number; geom: GeomKind } | null {
  const feats = map.queryRenderedFeatures([x, y], { layers: ['lines', 'poly-fill'] });
  for (const f of feats) {
    const id = Number((f.properties as { id?: number } | null)?.id);
    if (!Number.isFinite(id)) continue;
    const way = data.ways.get(id);
    if (!way || isWayDeleted(id)) continue;
    return { id, geom: geomForWay(way) };
  }
  return null;
}

// ── Перетаскивание узла (Space / M / зажатая ЛКМ) ───────────────────────────
function startGrab(nodeId: number, source: 'space' | 'mouse' | 'move'): void {
  const node = data.nodes.get(nodeId);
  if (!node) return;
  grabbedNodeId = nodeId;
  grabOldPoint = [node.lon, node.lat];
  grabSource = source;
  closeRing();
  drawGeom = null;
  cancelDraft(true);
  syncGeomButtons();
  renderPresets();
  setStatus('Держим точку #' + nodeId + ': ведите мышью или WASD, пробел/клик/M — отпустить');
  moveGrabbedNodeToAim();
}
function moveGrabbedNodeToAim(): void {
  if (grabbedNodeId === null) return;
  const node = data.nodes.get(grabbedNodeId);
  if (!node) return;
  node.lon = aimLon;
  node.lat = aimLat;
  if (node.id > 0) dirtyNodes.add(node.id);
  else newNodes.add(node.id);
  scheduleRefresh();
  const pt = map.project([node.lon, node.lat]);
  if (ringState) { ringState.center = { x: pt.x, y: pt.y }; ringMenuEl.style.left = pt.x + 'px'; ringMenuEl.style.top = pt.y + 'px'; }
}
function endGrab(): void {
  if (grabbedNodeId === null) return;
  const id = grabbedNodeId;
  const node = data.nodes.get(id);
  const oldPoint = grabOldPoint;
  grabbedNodeId = null;
  grabOldPoint = null;
  if (!node || !oldPoint) { syncGeomButtons(); return; }
  const newPoint: LonLat = [node.lon, node.lat];
  const moved = Math.hypot((newPoint[0] - oldPoint[0]) * metersPerLon(player.lat), (newPoint[1] - oldPoint[1]) * M_PER_LAT) > 0.02;
  const applyPoint = (pt: LonLat): void => {
    const n = data.nodes.get(id);
    if (!n) return;
    n.lon = pt[0]; n.lat = pt[1];
    if (id > 0) dirtyNodes.add(id); else newNodes.add(id);
    scheduleRefresh();
    renderSelectedPanel();
  };
  if (moved) {
    pushHistory('перенос точки #' + id, () => applyPoint(oldPoint), () => applyPoint(newPoint));
    setStatus('Точка #' + id + ' перенесена');
  }
  syncGeomButtons();
  renderSelectedPanel();
}

// ── Создание и удаление объектов ─────────────────────────────────────────────
function addDraftPoint(): void {
  if (!drawGeom) { setStatus('Сначала выберите тип объекта слева или нажмите 1/2/3', true); return; }
  if (!activePresetId) { setStatus('Без типа объекта нельзя — выберите тип слева', true); return; }
  const preset = presetById(activePresetId);
  if (!preset || preset.geom !== drawGeom) { setStatus('Выберите тип объекта слева', true); return; }
  if (drawGeom === 'point') { createPointObject(preset, aimLon, aimLat); return; }
  draftPoints.push([aimLon, aimLat]);
  refreshDraft();
  const minPts = drawGeom === 'area' ? 3 : 2;
  setStatus('Вершин: ' + draftPoints.length + (draftPoints.length >= minPts ? ' · Enter/двойной клик — закончить' : ' · нужно ещё ' + (minPts - draftPoints.length)));
}
function finishDraft(): void {
  if (!drawGeom || drawGeom === 'point') return;
  const preset = activePresetId ? presetById(activePresetId) : null;
  if (!preset || preset.geom !== drawGeom) { setStatus('Без типа объекта нельзя — выберите тип слева', true); return; }
  const minPts = drawGeom === 'area' ? 3 : 2;
  if (draftPoints.length < minPts) { setStatus('Слишком мало вершин: нужно минимум ' + minPts, true); return; }
  createWayObject(preset, draftPoints.slice(), drawGeom === 'area');
  draftPoints = [];
  refreshDraft();
  activePresetId = activePresetId; // остаёмся в режиме, можно рисовать дальше
  setStatus('Объект «' + preset.label + '» создан · можно рисовать следующий или Esc');
}
function cancelDraft(silent = false): void {
  if (draftPoints.length === 0 && !drawGeom) return;
  draftPoints = [];
  refreshDraft();
  if (!silent) {
    if (!drawGeom) return;
    drawGeom = null;
    syncGeomButtons();
    renderPresets();
    setStatus('Рисование отменено');
  }
}
function createPointObject(preset: Preset, lon: number, lat: number): void {
  const id = nextNodeId--;
  const node: OsmNode = { type: 'node', id, version: 0, lat, lon, tags: { ...preset.tags } };
  data.nodes.set(id, node);
  newNodes.add(id);
  const undo = (): void => { deletedNodes.add(id); scheduleRefresh(); if (selection && selection.kind === 'node' && selection.id === id) clearSelection(); };
  const redo = (): void => { deletedNodes.delete(id); newNodes.add(id); scheduleRefresh(); };
  // Для новой точки проще удалять из data, а не помечать deleted (в экспорт не попадёт)
  const removeNew = (): void => { data.nodes.delete(id); newNodes.delete(id); scheduleRefresh(); if (selection && selection.kind === 'node' && selection.id === id) clearSelection(); };
  const restoreNew = (): void => { data.nodes.set(id, node); newNodes.add(id); scheduleRefresh(); };
  pushHistory('новая точка: ' + preset.label, removeNew, restoreNew);
  void undo; void redo;
  refreshWorld();
  selectObject('node', id, true);
  setStatusTextPreset(preset);
}
function setStatusTextPreset(preset: Preset): void {
  setStatus(preset.icon + ' ' + preset.label + ' — создано');
}
function createWayObject(preset: Preset, points: LonLat[], area: boolean): void {
  const wayId = nextWayId--;
  const nodeIds: number[] = [];
  const createdNodes: OsmNode[] = [];
  for (const pt of points) {
    const id = nextNodeId--;
    const node: OsmNode = { type: 'node', id, version: 0, lat: pt[1], lon: pt[0], tags: {} };
    data.nodes.set(id, node);
    newNodes.add(id);
    createdNodes.push(node);
    nodeIds.push(id);
  }
  if (area && nodeIds.length > 0) nodeIds.push(nodeIds[0]);
  const way: OsmWay = { type: 'way', id: wayId, version: 0, nodes: nodeIds, tags: { ...preset.tags } };
  data.ways.set(wayId, way);
  newWays.add(wayId);
  const removeNew = (): void => {
    data.ways.delete(wayId); newWays.delete(wayId);
    for (const n of createdNodes) { data.nodes.delete(n.id); newNodes.delete(n.id); }
    if (selection && selection.kind === 'way' && selection.id === wayId) clearSelection();
    scheduleRefresh();
  };
  const restoreNew = (): void => {
    for (const n of createdNodes) { data.nodes.set(n.id, n); newNodes.add(n.id); }
    data.ways.set(wayId, way); newWays.add(wayId);
    scheduleRefresh();
  };
  pushHistory((area ? 'новая площадь: ' : 'новая линия: ') + preset.label, removeNew, restoreNew);
  refreshWorld();
  selectObject('way', wayId, true);
  setStatus((area ? 'Площадь' : 'Линия') + ' «' + preset.label + '» создана');
}
function deleteSelected(): void {
  if (grabbedNodeId !== null) return;
  if (!selection) { setStatus('Ничего не выбрано', true); return; }
  const sel = selection;
  if (sel.kind === 'node') deleteNodeById(sel.id);
  else deleteWayById(sel.id);
}
function deleteNodeById(id: number): void {
  const node = data.nodes.get(id);
  if (!node) return;
  if (id < 0) {
    // Новая точка: убираем из данных и из way (если была вершиной)
    const affected: Array<{ way: OsmWay; oldNodes: number[] }> = [];
    for (const way of data.ways.values()) {
      if (way.nodes.includes(id)) affected.push({ way, oldNodes: way.nodes.slice() });
    }
    const apply = (): void => {
      for (const a of affected) {
        const w = data.ways.get(a.way.id);
        if (!w) continue;
        w.nodes = w.nodes.filter((n) => n !== id);
        if (w.id > 0) dirtyWays.add(w.id);
      }
      data.nodes.delete(id); newNodes.delete(id);
      if (selection && selection.kind === 'node' && selection.id === id) clearSelection();
      scheduleRefresh();
    };
    const undo = (): void => {
      data.nodes.set(id, node); newNodes.add(id);
      for (const a of affected) {
        const w = data.ways.get(a.way.id);
        if (!w) continue;
        w.nodes = a.oldNodes.slice();
      }
      scheduleRefresh();
    };
    apply();
    pushHistory('удаление точки #' + id, undo, apply);
    return;
  }
  const affected: Array<{ way: OsmWay; oldNodes: number[] }> = [];
  for (const way of data.ways.values()) {
    if (way.nodes.includes(id)) affected.push({ way, oldNodes: way.nodes.slice() });
  }
  const beforeTags = { ...node.tags };
  const apply = (): void => {
    for (const a of affected) {
      const w = data.ways.get(a.way.id);
      if (!w) continue;
      w.nodes = w.nodes.filter((n) => n !== id);
      if (w.id > 0) dirtyWays.add(w.id);
    }
    deletedNodes.add(id);
    if (selection && selection.kind === 'node' && selection.id === id) clearSelection();
    scheduleRefresh();
  };
  const undo = (): void => {
    deletedNodes.delete(id);
    node.tags = { ...beforeTags };
    for (const a of affected) {
      const w = data.ways.get(a.way.id);
      if (!w) continue;
      w.nodes = a.oldNodes.slice();
      if (w.id > 0) dirtyWays.add(w.id);
    }
    scheduleRefresh();
  };
  apply();
  pushHistory('удаление точки #' + id, undo, apply);
  setStatus('Точка #' + id + ' удалена (Ctrl+Z — вернуть)');
}
function deleteWayById(id: number): void {
  const way = data.ways.get(id);
  if (!way) return;
  if (id < 0) {
    const apply = (): void => {
      data.ways.delete(id); newWays.delete(id);
      if (selection && selection.kind === 'way' && selection.id === id) clearSelection();
      scheduleRefresh();
    };
    const undo = (): void => { data.ways.set(id, way); newWays.add(id); scheduleRefresh(); };
    apply();
    pushHistory('удаление линии/площади #' + id, undo, apply);
    return;
  }
  const apply = (): void => {
    deletedWays.add(id);
    if (selection && selection.kind === 'way' && selection.id === id) clearSelection();
    scheduleRefresh();
  };
  const undo = (): void => { deletedWays.delete(id); scheduleRefresh(); };
  apply();
  pushHistory('удаление линии/площади #' + id, undo, apply);
  setStatus('Объект #' + id + ' удалён (Ctrl+Z — вернуть)');
}

// ── Движение выбранной точки по M ───────────────────────────────────────────
function moveSelectedByKey(): void {
  if (grabbedNodeId !== null) { endGrab(); return; }
  if (!selection) { setStatus('Сначала выберите объект', true); return; }
  if (selection.kind === 'node') { startGrab(selection.id, 'move'); return; }
  const way = selectedWay();
  if (!way) return;
  let bestId: number | null = null;
  let bestD = Infinity;
  for (const nodeId of way.nodes) {
    const node = data.nodes.get(nodeId);
    if (!node || isNodeDeleted(nodeId)) continue;
    const d = Math.hypot((node.lon - aimLon) * metersPerLon(player.lat), (node.lat - aimLat) * M_PER_LAT);
    if (d < bestD) { bestD = d; bestId = nodeId; }
  }
  if (bestId === null) { setStatus('У этого объекта нет вершин', true); return; }
  startGrab(bestId, 'move');
}

// ── Экспорт .osm ─────────────────────────────────────────────────────────────
function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function tagsXml(tags: Record<string, string>, indent = '    '): string {
  return Object.entries(tags).filter(([k]) => k.trim() !== '').map(([k, v]) => indent + '<tag k="' + escapeXml(k) + '" v="' + escapeXml(v) + '"/>\n').join('');
}
function hasAnyChanges(): boolean {
  return dirtyNodes.size + dirtyWays.size + newNodes.size + newWays.size + deletedNodes.size + deletedWays.size > 0;
}
function buildOsmXml(): string {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<osm version="0.6" generator="osm-street-walker">\n';
  // Узлы: новые, изменённые, удалённые
  for (const id of newNodes) {
    if (deletedNodes.has(id)) continue;
    const node = data.nodes.get(id);
    if (!node) continue;
    xml += '  <node id="' + id + '" version="0" lat="' + node.lat.toFixed(7) + '" lon="' + node.lon.toFixed(7) + '">\n';
    xml += tagsXml(node.tags ?? {});
    xml += '  </node>\n';
  }
  for (const id of dirtyNodes) {
    if (id < 0 || deletedNodes.has(id)) continue;
    const node = data.nodes.get(id);
    if (!node) continue;
    xml += '  <node id="' + id + '" version="' + node.version + '" action="modify" lat="' + node.lat.toFixed(7) + '" lon="' + node.lon.toFixed(7) + '">\n';
    xml += tagsXml(node.tags ?? {});
    xml += '  </node>\n';
  }
  for (const id of deletedNodes) {
    if (id < 0) continue;
    const node = data.nodes.get(id);
    if (!node) continue;
    xml += '  <node id="' + id + '" version="' + node.version + '" action="delete"/>\n';
  }
  // Линии и площади
  for (const id of newWays) {
    if (deletedWays.has(id)) continue;
    const way = data.ways.get(id);
    if (!way) continue;
    xml += '  <way id="' + id + '" version="0">\n';
    for (const nodeId of way.nodes) xml += '    <nd ref="' + nodeId + '"/>\n';
    xml += tagsXml(way.tags ?? {});
    xml += '  </way>\n';
  }
  for (const id of dirtyWays) {
    if (id < 0 || deletedWays.has(id)) continue;
    const way = data.ways.get(id);
    if (!way) continue;
    xml += '  <way id="' + id + '" version="' + way.version + '" action="modify">\n';
    for (const nodeId of way.nodes) xml += '    <nd ref="' + nodeId + '"/>\n';
    xml += tagsXml(way.tags ?? {});
    xml += '  </way>\n';
  }
  for (const id of deletedWays) {
    if (id < 0) continue;
    const way = data.ways.get(id);
    if (!way) continue;
    xml += '  <way id="' + id + '" version="' + way.version + '" action="delete"/>\n';
  }
  xml += '</osm>\n';
  return xml;
}
function exportOsm(): void {
  if (!hasAnyChanges()) { setStatus('Нет изменений для экспорта', true); return; }
  const xml = buildOsmXml();
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'street-changes.osm';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  setStatus('Экспортировано: street-changes.osm');
}

// ── Персонаж: модалка и превью ───────────────────────────────────────────────
const PALETTES: Record<string, string[]> = {
  skin: ['#f2c9a5', '#e8b48a', '#c98d5f', '#8d5a3a', '#6b442a', '#ffd9c0'],
  arms: ['#f2c9a5', '#e8b48a', '#c98d5f', '#8d5a3a', '#6b442a', '#ffd9c0', '#ffd84a', '#4db5ff', '#ff7ad9', '#5be37f'],
  legs: ['#2b4c7e', '#1f2937', '#5b3a29', '#3b6e4c', '#7c3aed', '#e0483e', '#ffd23f', '#f8fafc'],
  torso: ['#e0483e', '#4db5ff', '#5be37f', '#ffd23f', '#ff7ad9', '#b589ff', '#ffa63d', '#f8fafc'],
  cap: ['#ffd23f', '#ff5d6c', '#4db5ff', '#5be37f', '#ff7ad9', '#b589ff', '#f8fafc', '#1f2937'],
  hair: ['#4a3728', '#1f1a17', '#b45309', '#eab308', '#d97706', '#7c3aed', '#f472b6', '#e5e7eb'],
  skirt: ['#7c3aed', '#ff5d6c', '#4db5ff', '#5be37f', '#ffd23f', '#ff7ad9', '#f8fafc'],
};
let editingChar: CharacterConfig = { ...characterConfig };
function drawCharPreview(cfg: CharacterConfig): void {
  const ctx = charPreviewEl.getContext('2d');
  if (!ctx) return;
  const W = charPreviewEl.width, H = charPreviewEl.height;
  ctx.clearRect(0, 0, W, H);
  const cx = W / 2;
  const line = (x1: number, y1: number, x2: number, y2: number, color: string, width = 10): void => {
    ctx.strokeStyle = '#0b1320'; ctx.lineWidth = width + 5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  };
  // голова
  ctx.fillStyle = '#0b1320'; ctx.beginPath(); ctx.arc(cx, 44, 20, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = cfg.skin; ctx.beginPath(); ctx.arc(cx, 44, 17, 0, Math.PI * 2); ctx.fill();
  if (cfg.gender === 'girl') {
    // Девочка — без кепки: волосы, чёлка и бантики цветом из настроек «кепки».
    ctx.fillStyle = cfg.hair; ctx.beginPath(); ctx.arc(cx, 39, 18, Math.PI, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx - 18, 48, 7, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 18, 48, 7, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx, 33, 15, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cfg.cap;
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.arc(cx + sx * 19, 62, 5, 0, Math.PI * 2); ctx.fill(); }
  } else {
    // Кепка.
    ctx.fillStyle = '#0b1320'; ctx.beginPath(); ctx.ellipse(cx, 29, 20, 10, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cfg.cap; ctx.beginPath(); ctx.ellipse(cx, 30, 16, 8, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cfg.cap; ctx.fillRect(cx + 2, 28, 22, 6);
  }
  // туловище
  line(cx, 82, cx, 125, cfg.torso, 20);
  // руки
  if (cfg.gender === 'girl') { ctx.fillStyle = cfg.skirt; ctx.beginPath(); ctx.moveTo(cx - 26, 120); ctx.lineTo(cx + 26, 120); ctx.lineTo(cx + 34, 150); ctx.lineTo(cx - 34, 150); ctx.closePath(); ctx.fill(); ctx.strokeStyle = '#0b1320'; ctx.lineWidth = 4; ctx.stroke(); }
  line(cx - 10, 86, cx - 34, 126, cfg.arms, 8);
  line(cx + 10, 86, cx + 34, 126, cfg.arms, 8);
  // ноги
  line(cx - 9, 128, cx - 18, 186, cfg.legs, 10);
  line(cx + 9, 128, cx + 18, 186, cfg.legs, 10);
}
function renderCharForm(): void {
  charFormEl.textContent = '';
  const addRow = (label: string, control: HTMLElement): void => {
    const row = document.createElement('div');
    row.className = 'char-row';
    const lab = document.createElement('div');
    lab.className = 'row-label';
    lab.textContent = label;
    row.append(lab, control);
    charFormEl.appendChild(row);
  };
  const genderRow = document.createElement('div');
  genderRow.className = 'gender-row';
  for (const [g, text] of [['boy', '👦 Мальчик'], ['girl', '👧 Девочка']] as Array<[CharacterConfig['gender'], string]>) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gender-btn' + (editingChar.gender === g ? ' active' : '');
    b.dataset.gender = g;
    b.textContent = text;
    b.addEventListener('click', () => { editingChar.gender = g; renderCharForm(); drawCharPreview(editingChar); characterLayer.setConfig(editingChar); });
    genderRow.appendChild(b);
  }
  addRow('Пол', genderRow);
  const swatchRow = (field: keyof Omit<CharacterConfig, 'gender'>, label: string): void => {
    const wrap = document.createElement('div');
    wrap.className = 'swatches';
    for (const color of PALETTES[field]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (editingChar[field].toLowerCase() === color.toLowerCase() ? ' active' : '');
      b.style.background = color;
      b.title = color;
      b.addEventListener('click', () => {
        editingChar[field] = color;
        renderCharForm();
        drawCharPreview(editingChar);
        characterLayer.setConfig(editingChar);
      });
      wrap.appendChild(b);
    }
    addRow(label, wrap);
  };
  swatchRow('skin', 'Цвет кожи');
  swatchRow('arms', 'Цвет рук');
  swatchRow('legs', 'Цвет ног');
  swatchRow('torso', 'Цвет туловища');
  swatchRow('cap', editingChar.gender === 'girl' ? 'Цвет бантиков' : 'Цвет кепочки');
  if (editingChar.gender === 'girl') {
    swatchRow('hair', 'Цвет волос');
    swatchRow('skirt', 'Цвет юбки');
  }
  drawCharPreview(editingChar);
}
function openCharacterModal(force: boolean): void {
  editingChar = { ...characterConfig };
  closeRing();
  cancelDraft(true);
  charModalEl.classList.remove('hidden');
  $id('char-cancel').classList.toggle('hidden', force || !hasSavedCharacter);
  $id('char-title').textContent = force ? 'Выбери человечка' : 'Настройка человечка';
  $id('char-hint').textContent = force ? 'Цвета можно будет поменять в любой момент кнопкой 🧍 слева.' : 'Цвета применяются сразу; «Отмена» вернёт прежние.';
  renderCharForm();
  characterLayer.setConfig(editingChar);
}
function closeCharacterModal(save: boolean): void {
  if (save) {
    characterConfig = { ...editingChar };
    localStorage.setItem(CHAR_KEY, JSON.stringify(characterConfig));
    hasSavedCharacter = true;
    characterLayer.setConfig(characterConfig);
    setStatus('Человечек готов! WASD — идти, мышь — прицел, 1/2/3 — рисовать');
  } else {
    characterLayer.setConfig(characterConfig);
  }
  charModalEl.classList.add('hidden');
}

// ── Управление движением, прыжки и цикл анимации ────────────────────────────
let lastFrame = performance.now();
let lastAddressMove: LonLat = [player.lon, player.lat];
let lastBhopStatusAt = 0;

function groundSpeed(): number { return BASE_SPEED * speedMul; }
function bhopSpeedCap(): number { return groundSpeed() * BHOP_MAX_SPEED_MUL; }

/**
 * Прыжок. Если с прошлого приземления прошло не больше BHOP_WINDOW, прыжок считается продолжением
 * серии («распрыг»): скорость растёт на BHOP_SPEED_GAIN, а начальная скорость прыжка — на BHOP_JUMP_GAIN
 * (то есть выше и длиннее каждый следующий прыжок). В воздухе скорость не тормозится трением земли.
 */
function tryJump(now: number): boolean {
  if (!motion.grounded) return false;
  if (now - motion.lastJumpAt < 100) return false;
  const chained = now - motion.landAt <= BHOP_WINDOW * 1000;
  if (chained) {
    motion.chain = Math.min(BHOP_MAX_CHAIN, motion.chain + 1);
    const sp = Math.hypot(player.vx, player.vz);
    if (sp > 0.05) {
      const target = Math.min(bhopSpeedCap(), sp * (1 + BHOP_SPEED_GAIN));
      player.vx *= target / sp;
      player.vz *= target / sp;
    }
  } else {
    motion.chain = 0;
  }
  motion.vy = JUMP_BASE_V * (1 + BHOP_JUMP_GAIN * motion.chain);
  motion.grounded = false;
  motion.lastJumpAt = now;
  if (motion.chain >= 1 && now - lastBhopStatusAt > 240) {
    lastBhopStatusAt = now;
    setStatus('🔥 Распрыг ×' + motion.chain + ' · скорость ' + Math.hypot(player.vx, player.vz).toFixed(1)
      + ' м/с · прыжок выше (' + (1 + BHOP_JUMP_GAIN * motion.chain).toFixed(2) + '×)');
  }
  return true;
}

/**
 * Перелезть через ближайшую преграду (пробел у забора/стены): если в пределах ~0.95 м есть кусок
 * забора/стены — прыгаем через него по дуге на другую сторону (вдоль взгляда героя).
 */
function tryVault(now: number): boolean {
  if (vaultState || !motion.grounded) return false;
  const [px, pz] = toPlanar(player.lon, player.lat);
  const near = nearestBarrierForVault(barrierData, px, pz, 0.95);
  if (!near) return false;
  const seg = near.piece;
  const sl = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az) || 1;
  let nx = -(seg.bz - seg.az) / sl, nz = (seg.bx - seg.ax) / sl; // нормаль к преграде
  const hr = (player.heading * Math.PI) / 180;
  const fx = Math.sin(hr), fz = Math.cos(hr);
  if (nx * fx + nz * fz < 0) { nx = -nx; nz = -nz; } // через преграду в ту сторону, куда смотрит герой
  const cx = seg.ax + (seg.bx - seg.ax) * near.t, cz = seg.az + (seg.bz - seg.az) * near.t;
  // Ищем безопасное место приземления за преградой (не внутри другой стены).
  let ex = cx + nx * 0.9, ez = cz + nz * 0.9;
  for (const step of [0.9, 1.05, 1.2, 1.35]) {
    const tx = cx + nx * step, tz = cz + nz * step;
    if (distanceToBarriers(barrierData, tx, tz, 0.6) >= 0.3) { ex = tx; ez = tz; break; }
  }
  vaultState = { sx: px, sz: pz, ex, ez, start: now, dur: 470, peak: 1.15 };
  motion.grounded = false;
  motion.vy = 0;
  motion.chain = 0;
  player.vx = 0; player.vz = 0;
  setStatus('Перелезаем через преграду…');
  return true;
}

function frame(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const modalOpen = !charModalEl.classList.contains('hidden') || !teleportModalEl.classList.contains('hidden')
    || !presetModalEl.classList.contains('hidden') || teleporting;
  const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
  let moving = false;
  if (!modalOpen && !typing) {
    // WASD — движение относительно камеры: W — туда, куда смотрит камера, A/D — стрейф влево/вправо.
    const forward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const strafe = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const yawRad = (cam.yaw * Math.PI) / 180;
    const fx = Math.sin(yawRad), fz = Math.cos(yawRad); // вперёд по камере (север = 0°, восток = 90°)
    const rx = Math.cos(yawRad), rz = -Math.sin(yawRad); // вправо от камеры
    let wishX = fx * forward + rx * strafe;
    let wishZ = fz * forward + rz * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0) { wishX /= wishLen; wishZ /= wishLen; }
    const hasInput = wishLen > 0;

    // Удержание пробела = автопрыжки (auto-bhop): как только приземлились — сразу следующий прыжок.
    if (spaceHeld && motion.grounded && !drawGeom && grabbedNodeId === null) {
      tryJump(now);
    }

    if (vaultState) {
      // Перелезаем через преграду: плавный бросок на другую сторону по дуге (столкновения не мешают).
      const vt = Math.min(1, Math.max(0, (now - vaultState.start) / vaultState.dur));
      const wx = vaultState.sx + (vaultState.ex - vaultState.sx) * vt;
      const wz = vaultState.sz + (vaultState.ez - vaultState.sz) * vt;
      const [vlon, vlat] = fromPlanar(wx, wz);
      player.lon = vlon; player.lat = vlat;
      motion.z = Math.sin(Math.PI * vt) * vaultState.peak;
      const targetHeading = (Math.atan2(vaultState.ex - vaultState.sx, vaultState.ez - vaultState.sz) * 180) / Math.PI;
      const vd = ((targetHeading - player.heading + 540) % 360) - 180;
      player.heading = (player.heading + Math.sign(vd) * Math.min(Math.abs(vd), 720 * dt) + 360) % 360;
      if (vt >= 1) {
        vaultState = null;
        motion.z = 0; motion.vy = 0; motion.grounded = true; motion.landAt = now; motion.chain = 0;
        player.vx = 0; player.vz = 0;
      }
    } else {
    if (motion.grounded) {
      // Серия распрыга сгорает, если не прыгнуть вовремя после приземления.
      if (motion.chain > 0 && now - motion.landAt > BHOP_WINDOW * 1000) motion.chain = 0;
      const maxSp = groundSpeed();
      if (hasInput) {
        const targetVx = wishX * maxSp, targetVz = wishZ * maxSp;
        const ax = targetVx - player.vx, az = targetVz - player.vz;
        const al = Math.hypot(ax, az);
        const step = GROUND_ACCEL * dt;
        if (al <= step) { player.vx = targetVx; player.vz = targetVz; }
        else { player.vx += (ax / al) * step; player.vz += (az / al) * step; }
      } else {
        const sp = Math.hypot(player.vx, player.vz);
        const dec = GROUND_DECEL * dt;
        if (sp <= dec) { player.vx = 0; player.vz = 0; }
        else { player.vx *= (sp - dec) / sp; player.vz *= (sp - dec) / sp; }
      }
    } else if (hasInput) {
      // В воздухе: «воздушное» ускорение — стрейф подруливает и слегка разгоняет, вперёд/назад почти не влияют.
      const accel = (strafe !== 0 ? AIR_STRAFE_ACCEL : AIR_STRAFE_ACCEL * 0.5) * dt;
      player.vx += wishX * accel;
      player.vz += wishZ * accel;
      const sp = Math.hypot(player.vx, player.vz);
      const cap = bhopSpeedCap();
      if (sp > cap) { player.vx *= cap / sp; player.vz *= cap / sp; }
    }

    // Человечек поворачивается только при ходьбе (в сторону движения), а не от вращения камеры.
    const speed = Math.hypot(player.vx, player.vz);
    if (speed > 0.15) {
      const targetHeading = (Math.atan2(player.vx, player.vz) * 180) / Math.PI;
      const diff = ((targetHeading - player.heading + 540) % 360) - 180;
      const maxTurn = 720 * dt;
      if (Math.abs(diff) <= maxTurn) player.heading = (targetHeading + 360) % 360;
      else player.heading = (player.heading + Math.sign(diff) * maxTurn + 360) % 360;
    }

    if (speed > 0.001) {
      // Движение с учётом заборов/стен: сквозь них нельзя, вдоль — можно скользить; ворота/калитки — проёмы.
      const [px, pz] = toPlanar(player.lon, player.lat);
      const qx = px + player.vx * dt, qz = pz + player.vz * dt;
      const res = resolveBarrierMove(barrierData, px, pz, qx, qz, PLAYER_RADIUS_M);
      if (res.blocked) {
        const adx = res.x - px, adz = res.z - pz;
        if (Math.abs(adx) < Math.abs(player.vx * dt) * 0.5) player.vx *= 0.25;
        if (Math.abs(adz) < Math.abs(player.vz * dt) * 0.5) player.vz *= 0.25;
      }
      const [nlon, nlat] = fromPlanar(res.x, res.z);
      player.lon = nlon; player.lat = nlat;
      moving = motion.grounded && speed > 0.5;
      if (speed > 0.3) walkPhase += dt * (motion.grounded ? Math.min(26, 7.5 + speedMul * 2.2) : 3.0);
    }
    // Часы анимации идут и в покое: герой на месте покачивается, переминается, вертит головой.
    if (motion.grounded) walkPhase += dt * (1 - (speed > 0.3 ? 1 : 0)) * 1.7;

    // Вертикальная физика прыжка.
    if (!motion.grounded) {
      motion.z += motion.vy * dt;
      motion.vy -= GRAVITY * dt;
      if (motion.z <= 0) {
        motion.z = 0;
        motion.vy = 0;
        motion.grounded = true;
        motion.landAt = now;
      }
    }

    if (speed > 0.3) {
      if (!lastLoadPoint || Math.hypot((player.lon - lastLoadPoint[0]) * metersPerLon(player.lat), (player.lat - lastLoadPoint[1]) * M_PER_LAT) > 120) {
        if (!loadingArea) void ensureAreaAround(player.lon, player.lat);
      }
      if (Math.hypot((player.lon - lastAddressMove[0]) * metersPerLon(player.lat), (player.lat - lastAddressMove[1]) * M_PER_LAT) > 25) {
        lastAddressMove = [player.lon, player.lat];
        void updateAddress();
      }
    }
    } // конец ветки «не перелезаем»
  } else {
    spaceHeld = false;
    walkPhase += dt * 1.5;
  }
  // Камера всегда привязана к человечку и своей ориентации (если он идёт на камеру — видно лицо).
  updateCamera();
  // Прицел всегда привязан к курсору и не дальше AIM_MAX_M от человечка.
  updateAimFromPointer();
  characterLayer.setPose(player.lon, player.lat, (player.heading * Math.PI) / 180, walkPhase, moving, motion.z, motion.grounded);
  coordsEl.textContent = player.lat.toFixed(6) + ', ' + player.lon.toFixed(6);
  syncUrlToAddressBar();
  map.triggerRepaint();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ── Ввод: клавиатура ─────────────────────────────────────────────────────────
function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}
window.addEventListener('keydown', (event) => {
  if (charModalEl.classList.contains('hidden') === false) {
    if (event.key === 'Escape' && hasSavedCharacter) closeCharacterModal(false);
    return;
  }
  if (presetModalEl.classList.contains('hidden') === false) {
    if (event.key === 'Escape') { event.preventDefault(); closePresetModal(); }
    return;
  }
  if (teleportModalEl.classList.contains('hidden') === false) {
    if (event.key === 'Escape') { event.preventDefault(); closeTeleportDialog(); }
    return;
  }
  if (teleporting) {
    if (event.code === 'Space') event.preventDefault();
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (event.code === 'KeyW' || event.code === 'KeyA' || event.code === 'KeyS' || event.code === 'KeyD'
      || event.code === 'ArrowUp' || event.code === 'ArrowDown' || event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    keys.add(event.code);
    event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') {
    event.preventDefault();
    if (event.shiftKey) redo(); else undo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyY')) {
    event.preventDefault();
    redo();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (event.code === 'Digit1' || event.key === '1') { event.preventDefault(); setDrawGeom('point'); return; }
  if (event.code === 'Digit2' || event.key === '2') { event.preventDefault(); setDrawGeom('line'); return; }
  if (event.code === 'Digit3' || event.key === '3') { event.preventDefault(); setDrawGeom('area'); return; }
  if (event.code === 'Space') {
    event.preventDefault();
    if (drawGeom) { addDraftPoint(); return; }
    if (grabbedNodeId !== null) { endGrab(); return; }
    // Выбранная точка рядом с прицелом: Пробел берёт её в руку (как и раньше).
    if (selection && selection.kind === 'node') {
      const selNode = data.nodes.get(selection.id);
      if (selNode && !isNodeDeleted(selNode.id)) {
        const d = Math.hypot((selNode.lon - aimLon) * metersPerLon(player.lat), (selNode.lat - aimLat) * M_PER_LAT);
        if (d <= 5) { startGrab(selNode.id, 'space'); return; }
      }
    }
    // У забора/стены Пробел — перелезть через преграду (если стоим вплотную).
    if (tryVault(performance.now())) return;
    // Иначе Пробел — прыжок; удержание даёт серию прыжков подряд (распрыг).
    spaceHeld = true;
    tryJump(performance.now());
    return;
  }
  if (event.key === 'Enter') {
    if (drawGeom && drawGeom !== 'point') { event.preventDefault(); finishDraft(); }
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    if (grabbedNodeId !== null) { endGrab(); return; }
    if (draftPoints.length > 0) { cancelDraft(); return; }
    if (ringState) { closeRing(); return; }
    if (selection) { clearSelection(); return; }
    if (drawGeom || activePresetId) { setDrawGeom(null); activePresetId = null; renderPresets(); setStatus('Режим рисования выключен'); return; }
    return;
  }
  if (key === 't' || event.code === 'KeyT') { event.preventDefault(); openTeleportDialog(); return; }
  if (key === 'm' || event.code === 'KeyM') { event.preventDefault(); moveSelectedByKey(); return; }
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelected(); return; }
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'Space') spaceHeld = false;
});
window.addEventListener('blur', () => { keys.clear(); spaceHeld = false; });

// ── Ввод: мышь / карта ───────────────────────────────────────────────────────
const canvas = map.getCanvas();
// Правой кнопкой вращаем камеру — системное меню браузера на карте не нужно.
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
map.on('mousemove', (event) => {
  pointerPx = { x: event.point.x, y: event.point.y };
  updateAimFromPointer();
});
map.on('mousedown', (event) => {
  if (charModalEl.classList.contains('hidden') === false) return;
  const button = event.originalEvent.button;
  if (button !== 0 && button !== 2) return;
  pointerPx = { x: event.point.x, y: event.point.y };
  updateAimFromPointer();
  // ПКМ в любом месте или ЛКМ по пустому месту (после сдвига мыши) — вращение камеры вокруг человечка.
  const node = button === 0 ? nearestNodeAtScreen(event.point.x, event.point.y, 12) : null;
  pointerDown = {
    startX: event.originalEvent.clientX, startY: event.originalEvent.clientY,
    lastX: event.originalEvent.clientX, lastY: event.originalEvent.clientY,
    nodeId: node ? node.id : null, dragging: false, orbit: button === 2, moved: false, button,
  };
  event.preventDefault();
});
window.addEventListener('mousemove', (event) => {
  if (!pointerDown) return;
  const dx = event.clientX - pointerDown.lastX;
  const dy = event.clientY - pointerDown.lastY;
  if (!pointerDown.moved && Math.hypot(event.clientX - pointerDown.startX, event.clientY - pointerDown.startY) > 5) {
    pointerDown.moved = true;
    if (pointerDown.button === 0 && pointerDown.nodeId !== null) {
      // Зажатая ЛКМ на узле — тащим узел за прицелом.
      pointerDown.dragging = true;
      startGrab(pointerDown.nodeId, 'mouse');
    } else if (!pointerDown.orbit) {
      pointerDown.orbit = true;
      canvas.style.cursor = 'grabbing';
    }
  }
  if (pointerDown.orbit && !pointerDown.dragging && (pointerDown.moved || pointerDown.button === 2)) {
    // Свободная камера, инвертированная по обеим осям: ведём мышь вправо — камера смотрит правее,
    // вниз — камера опускается ниже (к горизонту), вверх — поднимается и смотрит сверху.
    cam.yaw = (cam.yaw + dx * ORBIT_DEG_PER_PX + 3600) % 360;
    cam.pitch = Math.max(CAM_PITCH_MIN, Math.min(CAM_PITCH_MAX, cam.pitch - dy * PITCH_DEG_PER_PX));
    updateCamera();
    updateAimFromPointer();
  }
  pointerDown.lastX = event.clientX;
  pointerDown.lastY = event.clientY;
});
window.addEventListener('mouseup', (event) => {
  if (!pointerDown) return;
  const pd = pointerDown;
  pointerDown = null;
  canvas.style.cursor = '';
  if (pd.dragging) { if (grabbedNodeId !== null) endGrab(); return; }
  if (pd.button !== 0) return;
  // После вращения камеры (сдвиг мыши) клик не считается кликом по карте.
  if (pd.moved || pd.orbit) return;
  if (!(event.target instanceof Element) || !event.target.closest('#map') && !event.target.closest('.maplibregl-canvas-container')) return;
  if (grabbedNodeId !== null) { endGrab(); return; }
  handleMapClick(event.clientX, event.clientY);
});
function handleMapClick(clientX: number, clientY: number): void {
  if (drawGeom) {
    // Клик по земле в режиме рисования
    if (!activePresetId) { setStatus('Сначала выберите тип объекта слева', true); return; }
    addDraftPoint();
    return;
  }
  if (ringState && !(ringMenuEl.contains(document.elementFromPoint(clientX, clientY)))) {
    // клик вне меню — снимаем выделение
    closeRing();
    clearSelection();
    return;
  }
  const node = nearestNodeAtScreen(clientX, clientY, 15);
  if (node) { selectObject('node', node.id, true, clientX, clientY); return; }
  const way = wayAtScreen(clientX, clientY);
  if (way) { selectObject('way', way.id, true, clientX, clientY); return; }
  closeRing();
  clearSelection();
}
map.on('dblclick', () => {
  if (drawGeom && drawGeom !== 'point' && draftPoints.length > 0) finishDraft();
});
// Клик по карте: MapLibre click не используем, чтобы различать drag/click.

// ── Кнопки и панели ──────────────────────────────────────────────────────────
for (const tab of Array.from(document.querySelectorAll<HTMLButtonElement>('.geom-tab'))) {
  tab.addEventListener('click', () => {
    const geom = (tab.dataset.geom as GeomKind) ?? null;
    if (geom && drawGeom === geom && draftPoints.length === 0) {
      activePresetId = null;
      setDrawGeom(null);
      setStatus('Режим рисования выключен');
      return;
    }
    setDrawGeom(geom);
  });
}
customPresetAddBtn.addEventListener('click', () => openPresetModal(null));
saveAsPresetBtn.addEventListener('click', () => {
  if (!selection) return;
  const tags = selectedTags();
  const matched = findMatchingPreset(selection.geom, tags);
  openPresetModal(null, {
    label: matched ? matched.label : 'Мой пресет',
    icon: matched ? matched.icon : '🧩',
    geom: selection.geom,
    tags: { ...tags },
  });
});
presetGeomRowEl.addEventListener('click', (event) => {
  const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-geom]');
  if (!btn) return;
  editingPresetGeom = btn.dataset.geom as GeomKind;
  renderPresetGeomButtons();
});
presetTagAddBtn.addEventListener('click', () => {
  editingPresetTags.push({ key: '', value: '' });
  renderPresetTagRows();
  const inputs = presetTagsEl.querySelectorAll<HTMLInputElement>('.tag-k');
  inputs[inputs.length - 1]?.focus();
});
presetFromSelectionBtn.addEventListener('click', () => fillPresetTagsFromSelection());
$id('preset-cancel').addEventListener('click', () => closePresetModal());
$id('preset-save').addEventListener('click', () => savePresetFromModal());
presetDeleteBtn.addEventListener('click', () => {
  if (!editingPresetId) return;
  const id = editingPresetId;
  closePresetModal();
  deleteCustomPreset(id);
});
presetNameEl.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); savePresetFromModal(); } });
$id('teleport-btn').addEventListener('click', () => openTeleportDialog());
$id('teleport-cancel').addEventListener('click', () => closeTeleportDialog());
teleportGoBtn.addEventListener('click', () => { void submitTeleport(); });
teleportInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); void submitTeleport(); }
});
$id('undo-btn').addEventListener('click', () => undo());
$id('redo-btn').addEventListener('click', () => redo());
$id('export-btn').addEventListener('click', () => exportOsm());
$id('character-btn').addEventListener('click', () => openCharacterModal(!hasSavedCharacter));
$id('char-confirm').addEventListener('click', () => closeCharacterModal(true));
$id('char-cancel').addEventListener('click', () => closeCharacterModal(false));
$id('tool-move').addEventListener('click', () => moveSelectedByKey());
$id('tool-delete').addEventListener('click', () => deleteSelected());
$id('tool-cancel').addEventListener('click', () => {
  if (grabbedNodeId !== null) { endGrab(); return; }
  if (ringState) { closeRing(); return; }
  if (draftPoints.length > 0) { cancelDraft(); return; }
  if (selection) { clearSelection(); return; }
  if (drawGeom || activePresetId) { setDrawGeom(null); activePresetId = null; renderPresets(); }
});
for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.speed-btn'))) {
  btn.addEventListener('click', () => {
    speedMul = Number(btn.dataset.speed) || 2;
    updateSpeedButtons();
    setStatus('Скорость передвижения ×' + speedMul + ' — ' + Math.round(BASE_SPEED * speedMul * 3.6) + ' км/ч');
  });
}
function updateSpeedButtons(): void {
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.speed-btn'))) {
    btn.classList.toggle('active', Number(btn.dataset.speed) === speedMul);
  }
}
document.addEventListener('click', (event) => {
  const target = event.target as Element | null;
  if (ringState && target && !ringMenuEl.contains(target) && !target.closest('.speed-btn')) {
    // Клики по карте обрабатываются в mouseup; здесь закрываем меню при клике по панелям
    if (!target.closest('#map') && !target.closest('.maplibregl-canvas-container')) {
      closeRing();
    }
  }
});

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__walker = { map, data, player, cam, motion, characterLayer, signalsLayer, stops3d, xmas3d, barriers3d, getBarriers: () => barrierData, startTeleport, parseTeleportCoords, geocodeTeleport, selectObject, refreshWorld, setDrawGeom, tryJump, PRESET_BY_ID };
}

// Начальные данные/инициализация
renderPresets();
syncGeomButtons();
updateSpeedButtons();
renderSelectedPanel();
renderHistory();
coordsEl.textContent = player.lat.toFixed(6) + ', ' + player.lon.toFixed(6);
map.on('load', () => map.once('idle', () => updateAddress(true)));
