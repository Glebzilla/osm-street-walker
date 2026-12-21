export type GeomKind = 'point' | 'line' | 'area';

export interface Preset {
  id: string;
  /** Свой пресет пользователя (хранится в localStorage). */
  custom?: boolean;
  label: string;
  icon: string;
  geom: GeomKind;
  group: string;
  color: string;
  tags: Record<string, string>;
}

/** Популярные типы объектов OSM для точечных, линейных и площадных объектов. */
export const PRESETS: Preset[] = [
  // ── Точки ──────────────────────────────────────────────────────────────
  { id: 'crossing', label: 'Пешеходный переход', icon: '🚶', geom: 'point', group: 'Дорога', color: '#f8fafc',
    tags: { highway: 'crossing', 'crossing:markings': 'zebra', 'crossing:signals': 'no' } },
  { id: 'crossing_signals', label: 'Переход со светофором', icon: '🚦', geom: 'point', group: 'Дорога', color: '#fbbf24',
    tags: { highway: 'crossing', 'crossing:markings': 'zebra', 'crossing:signals': 'yes' } },
  { id: 'traffic_signals', label: 'Светофор', icon: '🚦', geom: 'point', group: 'Дорога', color: '#ef4444',
    tags: { highway: 'traffic_signals', traffic_signals: 'signal' } },
  { id: 'stop', label: 'Знак STOP', icon: '🛑', geom: 'point', group: 'Дорога', color: '#dc2626',
    tags: { highway: 'stop', direction: 'forward' } },
  { id: 'give_way', label: 'Уступить дорогу', icon: '🔻', geom: 'point', group: 'Дорога', color: '#f97316',
    tags: { highway: 'give_way', direction: 'forward' } },
  { id: 'bump', label: 'Лежачий полицейский (узкий)', icon: '⛰️', geom: 'point', group: 'Дорога', color: '#f59e0b',
    tags: { traffic_calming: 'bump' } },
  { id: 'hump', label: 'Лежачий полицейский (широкий)', icon: '⛰️', geom: 'point', group: 'Дорога', color: '#f59e0b',
    tags: { traffic_calming: 'hump' } },
  { id: 'table', label: 'Приподнятая площадка', icon: '🟨', geom: 'point', group: 'Дорога', color: '#eab308',
    tags: { traffic_calming: 'table' } },
  { id: 'speed20', label: 'Ограничение скорости 20', icon: '2️⃣0️⃣', geom: 'point', group: 'Дорога', color: '#ef4444',
    tags: { traffic_sign: 'RU:3.24', maxspeed: '20' } },
  { id: 'speed40', label: 'Ограничение скорости 40', icon: '4️⃣0️⃣', geom: 'point', group: 'Дорога', color: '#ef4444',
    tags: { traffic_sign: 'RU:3.24', maxspeed: '40' } },
  { id: 'speed30', label: 'Ограничение скорости 30', icon: '3️⃣0️⃣', geom: 'point', group: 'Дорога', color: '#ef4444',
    tags: { traffic_sign: 'RU:3.24', maxspeed: '30' } },
  { id: 'speed60', label: 'Ограничение скорости 60', icon: '6️⃣0️⃣', geom: 'point', group: 'Дорога', color: '#ef4444',
    tags: { traffic_sign: 'RU:3.24', maxspeed: '60' } },
  { id: 'speed_camera', label: 'Камера скорости', icon: '📷', geom: 'point', group: 'Дорога', color: '#f43f5e',
    tags: { highway: 'speed_camera' } },
  { id: 'tree', label: 'Дерево', icon: '🌳', geom: 'point', group: 'Зелень', color: '#22c55e',
    tags: { natural: 'tree' } },
  { id: 'shrub', label: 'Куст', icon: '🌿', geom: 'point', group: 'Зелень', color: '#4ade80',
    tags: { natural: 'shrub' } },
  { id: 'bus_stop', label: 'Остановка', icon: '🚌', geom: 'point', group: 'Город', color: '#38bdf8',
    tags: { highway: 'bus_stop', public_transport: 'platform' } },
  { id: 'bench', label: 'Скамейка', icon: '🪑', geom: 'point', group: 'Город', color: '#d97706',
    tags: { amenity: 'bench' } },
  { id: 'waste_basket', label: 'Урна', icon: '🗑️', geom: 'point', group: 'Город', color: '#64748b',
    tags: { amenity: 'waste_basket' } },
  { id: 'street_lamp', label: 'Фонарь', icon: '💡', geom: 'point', group: 'Город', color: '#facc15',
    tags: { highway: 'street_lamp' } },
  { id: 'toilets', label: 'Туалет', icon: '🚻', geom: 'point', group: 'Город', color: '#60a5fa',
    tags: { amenity: 'toilets' } },
  { id: 'cafe', label: 'Кафе', icon: '☕', geom: 'point', group: 'Город', color: '#c084fc',
    tags: { amenity: 'cafe' } },
  { id: 'bicycle_parking', label: 'Велопарковка', icon: '🚲', geom: 'point', group: 'Город', color: '#34d399',
    tags: { amenity: 'bicycle_parking' } },
  { id: 'picnic_table', label: 'Столик для пикника', icon: '🧺', geom: 'point', group: 'Город', color: '#fb923c',
    tags: { leisure: 'picnic_table' } },
  { id: 'gate', label: 'Ворота (проём в заборе)', icon: '🚪', geom: 'point', group: 'Город', color: '#d97706',
    tags: { barrier: 'gate' } },
  { id: 'wicket', label: 'Калитка (проём в заборе)', icon: '🚪', geom: 'point', group: 'Город', color: '#f59e0b',
    tags: { barrier: 'wicket' } },

  // ── Линии ──────────────────────────────────────────────────────────────
  { id: 'road_residential', label: 'Улица', icon: '🛣️', geom: 'line', group: 'Дороги', color: '#e2e8f0',
    tags: { highway: 'residential' } },
  { id: 'footway', label: 'Пешеходная дорожка', icon: '🚶', geom: 'line', group: 'Дороги', color: '#fde047',
    tags: { highway: 'footway' } },
  { id: 'pedestrian', label: 'Пешеходная улица', icon: '🚶‍♂️', geom: 'line', group: 'Дороги', color: '#fde68a',
    tags: { highway: 'pedestrian' } },
  { id: 'living_street', label: 'Жилая улица', icon: '🏘️', geom: 'line', group: 'Дороги', color: '#e2e8f0',
    tags: { highway: 'living_street' } },
  { id: 'primary', label: 'Главная дорога', icon: '🛣️', geom: 'line', group: 'Дороги', color: '#fb923c',
    tags: { highway: 'primary' } },
  { id: 'service', label: 'Проезд', icon: '🚗', geom: 'line', group: 'Дороги', color: '#cbd5e1',
    tags: { highway: 'service' } },
  { id: 'track', label: 'Грунтовка', icon: '🛤️', geom: 'line', group: 'Дороги', color: '#d6b98c',
    tags: { highway: 'track' } },
  { id: 'path', label: 'Тропа', icon: '🥾', geom: 'line', group: 'Дороги', color: '#bef264',
    tags: { highway: 'path' } },
  { id: 'cycleway', label: 'Велодорожка', icon: '🚲', geom: 'line', group: 'Дороги', color: '#34d399',
    tags: { highway: 'cycleway' } },
  { id: 'steps', label: 'Лестница', icon: '🪜', geom: 'line', group: 'Дороги', color: '#b45309',
    tags: { highway: 'steps' } },
  { id: 'stream', label: 'Ручей', icon: '💧', geom: 'line', group: 'Природа', color: '#38bdf8',
    tags: { waterway: 'stream' } },
  { id: 'river', label: 'Река', icon: '🌊', geom: 'line', group: 'Природа', color: '#0ea5e9',
    tags: { waterway: 'river' } },
  { id: 'tree_row', label: 'Ряд деревьев', icon: '🌲', geom: 'line', group: 'Зелень', color: '#16a34a',
    tags: { natural: 'tree_row' } },
  { id: 'hedge', label: 'Живая изгородь', icon: '🌿', geom: 'line', group: 'Зелень', color: '#15803d',
    tags: { barrier: 'hedge' } },
  { id: 'fence', label: 'Забор', icon: '🚧', geom: 'line', group: 'Ограды', color: '#94a3b8',
    tags: { barrier: 'fence' } },
  { id: 'fence_metal', label: 'Забор металлический', icon: '🚧', geom: 'line', group: 'Ограды', color: '#8b99ad',
    tags: { barrier: 'fence', material: 'metal' } },
  { id: 'fence_wood', label: 'Забор деревянный', icon: '🪵', geom: 'line', group: 'Ограды', color: '#b07a45',
    tags: { barrier: 'fence', material: 'wood' } },
  { id: 'fence_concrete', label: 'Забор из бетонных плит', icon: '🧱', geom: 'line', group: 'Ограды', color: '#9aa3ab',
    tags: { barrier: 'fence', material: 'concrete' } },
  { id: 'wall', label: 'Стена', icon: '🧱', geom: 'line', group: 'Ограды', color: '#a8a29e',
    tags: { barrier: 'wall' } },
  { id: 'wall_brick', label: 'Стена кирпичная', icon: '🧱', geom: 'line', group: 'Ограды', color: '#b3573d',
    tags: { barrier: 'wall', material: 'brick' } },
  { id: 'wall_concrete', label: 'Стена бетонная', icon: '🧱', geom: 'line', group: 'Ограды', color: '#9aa3ab',
    tags: { barrier: 'wall', material: 'concrete' } },
  { id: 'rail', label: 'Ж/Д путь', icon: '🚆', geom: 'line', group: 'Дороги', color: '#9ca3af',
    tags: { railway: 'rail' } },

  // ── Площади ────────────────────────────────────────────────────────────
  { id: 'building', label: 'Дом', icon: '🏠', geom: 'area', group: 'Город', color: '#93a4c3',
    tags: { building: 'yes' } },
  { id: 'wood', label: 'Лес', icon: '🌳', geom: 'area', group: 'Зелень', color: '#16a34a',
    tags: { natural: 'wood' } },
  { id: 'park', label: 'Парк', icon: '🏞️', geom: 'area', group: 'Зелень', color: '#4ade80',
    tags: { leisure: 'park' } },
  { id: 'grass', label: 'Газон', icon: '🌱', geom: 'area', group: 'Зелень', color: '#65a30d',
    tags: { landuse: 'grass' } },
  { id: 'meadow', label: 'Луг', icon: '🌾', geom: 'area', group: 'Природа', color: '#84cc16',
    tags: { landuse: 'meadow' } },
  { id: 'farmland', label: 'Поле', icon: '🌾', geom: 'area', group: 'Природа', color: '#ca8a04',
    tags: { landuse: 'farmland' } },
  { id: 'scrub', label: 'Кустарник', icon: '🌿', geom: 'area', group: 'Зелень', color: '#15803d',
    tags: { natural: 'scrub' } },
  { id: 'water', label: 'Водоём', icon: '💧', geom: 'area', group: 'Природа', color: '#0ea5e9',
    tags: { natural: 'water' } },
  { id: 'residential_area', label: 'Жилая зона', icon: '🏘️', geom: 'area', group: 'Город', color: '#a8a29e',
    tags: { landuse: 'residential' } },
  { id: 'orchard', label: 'Сад', icon: '🍎', geom: 'area', group: 'Зелень', color: '#4d7c0f',
    tags: { landuse: 'orchard' } },
  { id: 'allotments', label: 'Огороды', icon: '🥕', geom: 'area', group: 'Зелень', color: '#65a30d',
    tags: { landuse: 'allotments' } },
  { id: 'playground', label: 'Детская площадка', icon: '🛝', geom: 'area', group: 'Город', color: '#f472b6',
    tags: { leisure: 'playground' } },
  { id: 'parking', label: 'Парковка', icon: '🅿️', geom: 'area', group: 'Город', color: '#64748b',
    tags: { amenity: 'parking' } },
  { id: 'garden', label: 'Сад', icon: '🌻', geom: 'area', group: 'Зелень', color: '#22c55e',
    tags: { leisure: 'garden' } },
  { id: 'cemetery', label: 'Кладбище', icon: '🪦', geom: 'area', group: 'Город', color: '#6b7280',
    tags: { landuse: 'cemetery' } },
  { id: 'industrial', label: 'Промзона', icon: '🏭', geom: 'area', group: 'Город', color: '#78716c',
    tags: { landuse: 'industrial' } },
  { id: 'pitch', label: 'Спортплощадка', icon: '⚽', geom: 'area', group: 'Город', color: '#22c55e',
    tags: { leisure: 'pitch' } },
  { id: 'sports_centre', label: 'Спорткомплекс', icon: '🏟️', geom: 'area', group: 'Город', color: '#38bdf8',
    tags: { leisure: 'sports_centre' } },
  { id: 'village_green', label: 'Зелёная зона', icon: '🌳', geom: 'area', group: 'Зелень', color: '#4ade80',
    tags: { landuse: 'village_green' } },
  { id: 'construction', label: 'Стройка', icon: '🚧', geom: 'area', group: 'Город', color: '#f59e0b',
    tags: { landuse: 'construction' } },
];

export const PRESET_BY_ID = new Map(PRESETS.map((preset) => [preset.id, preset]));

export function presetsForGeom(geom: GeomKind): Preset[] {
  return PRESETS.filter((preset) => preset.geom === geom);
}

/** Самый точный пресет, теги которого являются подмножеством тегов объекта. */
export function findMatchingPreset(geom: GeomKind, tags: Record<string, string>): Preset | null {
  let best: Preset | null = null;
  let bestScore = -1;
  for (const preset of PRESETS) {
    if (preset.geom !== geom) continue;
    const keys = Object.keys(preset.tags);
    if (keys.length === 0) continue;
    if (!keys.every((key) => (tags[key] ?? '') === preset.tags[key])) continue;
    if (keys.length > bestScore) { best = preset; bestScore = keys.length; }
  }
  return best;
}

/** Популярные значения тегов OSM, которых нет среди пресетов. */
const COMMON_VALUES: Record<string, string[]> = {
  'crossing:markings': ['zebra', 'none', 'dots', 'ladder', 'ladder:skewed', 'dashes', 'give_way', 'surface'],
  'crossing:signals': ['yes', 'no'],
  'crossing:island': ['yes', 'no'],
  crossing: ['zebra', 'unmarked', 'traffic_signals', 'marked'],
  traffic_calming: ['bump', 'hump', 'table', 'cushion', 'chicane', 'choker', 'rumble_strip', 'dip', 'island', 'mini_roundabout', 'yes'],
  direction: ['forward', 'backward', 'both'],
  maxspeed: ['5', '10', '15', '20', '30', '40', '50', '60', '70', '80', '90', '100', '110', '130'],
  oneway: ['yes', 'no', '-1'],
  surface: ['asphalt', 'paving_stones', 'concrete', 'gravel', 'dirt', 'grass', 'cobblestone', 'wood', 'sand', 'ground'],
  lanes: ['1', '2', '3', '4', '5', '6'],
  traffic_signals: ['signal', 'pedestrian_crossing', 'traffic_signals', 'blinker', 'emergency'],
  highway: ['crossing', 'traffic_signals', 'stop', 'give_way', 'street_lamp', 'bus_stop', 'speed_camera', 'milestone', 'turning_circle', 'mini_roundabout', 'residential', 'footway', 'service', 'track', 'path', 'cycleway', 'steps', 'pedestrian', 'living_street', 'unclassified', 'tertiary', 'secondary', 'primary'],
  natural: ['tree', 'shrub', 'wood', 'tree_row', 'water', 'scrub', 'grassland', 'wetland', 'peak', 'stone'],
  landuse: ['residential', 'grass', 'meadow', 'farmland', 'orchard', 'allotments', 'industrial', 'commercial', 'retail', 'cemetery', 'construction', 'village_green', 'recreation_ground'],
  building: ['yes', 'house', 'apartments', 'garage', 'garages', 'detached', 'residential', 'commercial', 'industrial', 'school', 'church', 'retail', 'roof', 'hut'],
  leisure: ['park', 'playground', 'garden', 'pitch', 'sports_centre', 'picnic_table', 'fitness_station', 'dog_park', 'fitness_centre', 'common'],
  barrier: ['fence', 'hedge', 'wall', 'retaining_wall', 'guard_rail', 'bollard', 'gate', 'kerb', 'cycle_barrier'],
  amenity: ['bench', 'waste_basket', 'parking', 'cafe', 'restaurant', 'school', 'pharmacy', 'bank', 'toilets', 'drinking_water', 'fountain', 'bicycle_parking', 'shelter', 'post_box', 'recycling', 'kindergarten', 'fast_food'],
  public_transport: ['platform', 'stop_position', 'station'],
  waterway: ['stream', 'river', 'canal', 'ditch', 'drain', 'waterfall'],
  railway: ['rail', 'tram', 'subway', 'light_rail', 'narrow_gauge', 'platform', 'level_crossing', 'crossing', 'halt'],
  traffic_sign: ['RU:3.24', 'RU:3.20', 'RU:5.19.1', 'RU:5.19.2', 'RU:5.20', 'RU:1.17', 'RU:2.1', 'RU:2.4', 'RU:3.1', 'RU:3.2'],
  sidewalk: ['both', 'left', 'right', 'no', 'yes', 'separate'],
  lit: ['yes', 'no', '24/7', 'automatic'],
  incline: ['up', 'down', 'steep', '0%', '5%', '10%'],
  // Остановки и их обустройство.
  tactile_paving: ['yes', 'contrasted', 'partial', 'incorrect', 'primitive', 'no'],
  shelter: ['yes', 'no'],
  bench: ['yes', 'no'],
  bin: ['yes', 'no'],
  departures_board: ['yes', 'realtime', 'timetable', 'delay', 'no'],
  wheelchair: ['yes', 'no', 'limited', 'designated'],
  kerb: ['raised', 'lowered', 'flush', 'rolled', 'no'],
  // Прочие частые теги (со свободным значением — вводятся вручную).
  smoothness: ['excellent', 'good', 'intermediate', 'bad', 'very_bad', 'horrible'],
  tracktype: ['grade1', 'grade2', 'grade3', 'grade4', 'grade5'],
  foot: ['yes', 'no', 'designated', 'permissive'],
  bicycle: ['yes', 'no', 'designated', 'permissive'],
  'building:levels': ['1', '2', '3', '4', '5', '9', '12', '16', '25'],
  material: ['metal', 'wood', 'brick', 'concrete', 'concrete_panels', 'stone', 'glass', 'chain_link'],
  fence_type: ['metal', 'wood', 'brick', 'concrete', 'chain_link', 'wire', 'hedge', 'picket'],
  wall: ['brick', 'concrete', 'stone', 'dry_stone'],
  height: ['1', '1.2', '1.5', '1.8', '2', '2.2', '2.5', '3'],
  name: [],
  ref: [],
  operator: [],
  network: [],
  'addr:housenumber': [],
  'addr:street': [],
  description: [],
};

/** Русские названия распространённых значений тегов (для лепестков и превью). */
const VALUE_NAMES: Record<string, Record<string, string>> = {
  tactile_paving: { yes: 'есть', contrasted: 'контрастное', partial: 'частичное', incorrect: 'неправильное', primitive: 'примитивное', no: 'нет' },
  shelter: { yes: 'есть', no: 'нет' },
  bench: { yes: 'есть', no: 'нет' },
  bin: { yes: 'есть', no: 'нет' },
  departures_board: { yes: 'есть', realtime: 'реальное время', timetable: 'расписание', delay: 'задержки', no: 'нет' },
  wheelchair: { yes: 'доступно', no: 'недоступно', limited: 'ограниченно', designated: 'оборудовано' },
  kerb: { raised: 'высокий', lowered: 'опущенный', flush: 'заподлицо', rolled: 'скошенный', no: 'нет' },
  surface: { asphalt: 'асфальт', paving_stones: 'плитка', concrete: 'бетон', gravel: 'гравий', dirt: 'грунт', grass: 'трава', cobblestone: 'брусчатка', wood: 'дерево', sand: 'песок', ground: 'земля' },
  lit: { yes: 'есть', no: 'нет', '24/7': 'круглосуточно', automatic: 'автоматическое' },
  crossing: { zebra: 'зебра', unmarked: 'без разметки', traffic_signals: 'со светофором', marked: 'с разметкой' },
  'crossing:markings': { zebra: 'зебра', none: 'нет', dots: 'точки', ladder: 'лестница', 'ladder:skewed': 'косая лестница', dashes: 'штрихи', give_way: 'уступить дорогу', surface: 'по покрытию' },
  'crossing:signals': { yes: 'есть', no: 'нет' },
  smoothness: { excellent: 'отличная', good: 'хорошая', intermediate: 'средняя', bad: 'плохая', very_bad: 'очень плохая', horrible: 'ужасная' },
  foot: { yes: 'можно', no: 'нельзя', designated: 'выделено', permissive: 'разрешено' },
  bicycle: { yes: 'можно', no: 'нельзя', designated: 'выделено', permissive: 'разрешено' },
  oneway: { yes: 'одностороннее', no: 'двустороннее', '-1': 'против направления' },
  direction: { forward: 'вперёд', backward: 'назад', both: 'в обе стороны' },
  incline: { up: 'вверх', down: 'вниз', steep: 'крутой' },
  sidewalk: { both: 'с двух сторон', left: 'слева', right: 'справа', no: 'нет', yes: 'есть', separate: 'отдельный' },
  material: { metal: 'металл', wood: 'дерево', brick: 'кирпич', concrete: 'бетон', concrete_panels: 'бетонные плиты', stone: 'камень', glass: 'стекло', chain_link: 'сетка-рабица' },
  fence_type: { metal: 'металл', wood: 'дерево', brick: 'кирпич', concrete: 'бетон', chain_link: 'сетка-рабица', wire: 'проволока', hedge: 'живая изгородь', picket: 'штакетник' },
  wall: { brick: 'кирпич', concrete: 'бетон', stone: 'камень', dry_stone: 'сухая кладка' },
  height: { '1': '1 м', '1.2': '1.2 м', '1.5': '1.5 м', '1.8': '1.8 м', '2': '2 м', '2.2': '2.2 м', '2.5': '2.5 м', '3': '3 м' },
};

/** Человекочитаемые названия ключей тегов (для «Добавить тег» и превью). */
const KEY_LABELS: Record<string, string> = {
  tactile_paving: 'Тактильное покрытие', shelter: 'Навес / укрытие', bench: 'Скамейка', bin: 'Урна',
  lit: 'Освещение', departures_board: 'Табло', wheelchair: 'Доступность (коляска)', kerb: 'Бордюр',
  name: 'Название', ref: 'Номер / код', operator: 'Оператор', network: 'Сеть',
  surface: 'Покрытие', smoothness: 'Ровность', tracktype: 'Тип покрытия', maxspeed: 'Ограничение скорости',
  lanes: 'Полос', oneway: 'Одностороннее', sidewalk: 'Тротуар', incline: 'Уклон', foot: 'Пешеходы', bicycle: 'Велосипед',
  'addr:housenumber': 'Номер дома', 'addr:street': 'Улица', 'building:levels': 'Этажей',
  crossing: 'Переход', 'crossing:markings': 'Разметка перехода', 'crossing:signals': 'Светофор на переходе',
  traffic_calming: 'Успокоение движения', traffic_signals: 'Светофор', traffic_sign: 'Дорожный знак',
  highway: 'Дорога / тип', natural: 'Природа', landuse: 'Землепользование', building: 'Здание', leisure: 'Досуг',
  barrier: 'Преграда', amenity: 'Благоустройство', public_transport: 'Общественный транспорт',
  waterway: 'Водный объект', railway: 'Железная дорога', direction: 'Направление', description: 'Описание',
  material: 'Материал', fence_type: 'Тип забора', wall: 'Тип стены', height: 'Высота',
};

export function labelForKey(key: string): string {
  return KEY_LABELS[key] ?? key;
}

/** Какие теги можно добавить к объекту данной геометрии (популярные, которых ещё нет на объекте). */
const ADDABLE_TAGS: Record<GeomKind, string[]> = {
  point: ['tactile_paving', 'shelter', 'bench', 'bin', 'lit', 'departures_board', 'wheelchair', 'kerb', 'name', 'ref', 'operator', 'surface', 'description'],
  line: ['surface', 'material', 'height', 'fence_type', 'wall', 'smoothness', 'tracktype', 'lit', 'name', 'sidewalk', 'lanes', 'oneway', 'maxspeed', 'foot', 'bicycle', 'incline', 'wheelchair', 'description'],
  area: ['name', 'building:levels', 'addr:housenumber', 'addr:street', 'surface', 'lit', 'wheelchair', 'description'],
};

export function addableTagsFor(geom: GeomKind, existing: Record<string, string>): Array<{ key: string; label: string; icon: string }> {
  const out: Array<{ key: string; label: string; icon: string }> = [];
  for (const key of ADDABLE_TAGS[geom]) {
    if (key in existing) continue;
    out.push({ key, label: labelForKey(key), icon: iconForTagKey(key) });
  }
  return out;
}
const VALUE_LABELS: Record<string, string> = {
  'crossing:markings': 'разметка', 'crossing:signals': 'со светофором', crossing: 'переход',
  traffic_calming: 'успокоение движения', direction: 'направление', maxspeed: 'ограничение скорости, км/ч',
  oneway: 'одностороннее', surface: 'покрытие', lanes: 'полос', traffic_signals: 'светофор',
  natural: 'природа', landuse: 'землепользование', building: 'здание', leisure: 'досуг',
  barrier: 'преграда', amenity: 'благоустройство', public_transport: 'общественный транспорт',
  waterway: 'водный объект', railway: 'железная дорога', traffic_sign: 'дорожный знак',
  sidewalk: 'тротуар', lit: 'освещение', incline: 'уклон', highway: 'дорога',
  tactile_paving: 'тактильное покрытие', shelter: 'навес', bench: 'скамейка', bin: 'урна', departures_board: 'табло',
  wheelchair: 'доступность', kerb: 'бордюр', smoothness: 'ровность', tracktype: 'тип покрытия', foot: 'пешеходы', bicycle: 'велосипед',
};

/** Значения тега key из пресетов той же геометрии + популярные значения OSM + текущее значение. */
export function tagValuesFor(geom: GeomKind, key: string, current: string): Array<{ value: string; label: string; tags: Record<string, string> }> {
  const map = new Map<string, { value: string; label: string; tags: Record<string, string> }>();
  for (const preset of presetsForGeom(geom)) {
    const value = preset.tags[key];
    if (value === undefined) continue;
    if (!map.has(value)) map.set(value, { value, label: preset.label, tags: preset.tags });
  }
  const common = COMMON_VALUES[key] ?? [];
  for (const value of common) {
    if (map.has(value)) continue;
    // Для highway у площадей нет смысла в списке дорожных типов.
    if (key === 'highway' && geom !== 'point' && !['residential', 'footway', 'service', 'track', 'path', 'cycleway', 'steps', 'pedestrian', 'living_street', 'unclassified', 'tertiary', 'secondary', 'primary'].includes(value)) continue;
    if (key === 'railway' && geom !== 'line' && !['platform', 'level_crossing', 'crossing', 'tram', 'rail', 'subway'].includes(value)) continue;
    const ru = VALUE_NAMES[key]?.[value];
    map.set(value, { value, label: ru ?? ((VALUE_LABELS[key] ? VALUE_LABELS[key] + ': ' : '') + value), tags: {} });
  }
  if (current && !map.has(current)) map.set(current, { value: current, label: VALUE_NAMES[key]?.[current] ?? current, tags: {} });
  return [...map.values()];
}

const TAG_ICONS: Record<string, string> = {
  highway: '🛣️',
  crossing: '🚶',
  'crossing:markings': '🦓',
  'crossing:signals': '🚦',
  traffic_signals: '🚦',
  traffic_sign: '⚠️',
  maxspeed: '🔢',
  traffic_calming: '⛰️',
  direction: '➡️',
  natural: '🌿',
  landuse: '🌾',
  building: '🏠',
  leisure: '🏞️',
  barrier: '🚧',
  waterway: '💧',
  railway: '🚆',
  amenity: '🏙️',
  public_transport: '🚌',
  name: '🏷️',
  surface: '🪨',
  lanes: '🛣️',
  oneway: '➡️',
  tactile_paving: '🦯',
  shelter: '🛖',
  bench: '🪑',
  bin: '🗑️',
  departures_board: '📟',
  wheelchair: '♿',
  kerb: '🧱',
  smoothness: '🪨',
  'building:levels': '🏢',
  ref: '🔢',
  operator: '🏢',
  network: '🕸️',
  description: '📝',
  material: '🧱',
  fence_type: '🚧',
  wall: '🧱',
  height: '📏',
};

export function iconForTagKey(key: string): string {
  if (TAG_ICONS[key]) return TAG_ICONS[key];
  if (key.startsWith('name')) return '🏷️';
  return '🔖';
}

export function iconForTagValue(key: string, value: string): string {
  if (key === 'material') return value === 'metal' ? '🔩' : value === 'wood' ? '🪵' : value === 'brick' ? '🧱' : value.includes('concrete') ? '🧱' : value === 'glass' ? '🪟' : value === 'chain_link' ? '🕸️' : '🪨';
  if (key === 'height') return '📏';
  if (key === 'tactile_paving') return value === 'yes' ? '🦯' : value === 'contrasted' ? '🟡' : value === 'partial' ? '◐' : value === 'incorrect' ? '❌' : value === 'primitive' ? '▫️' : '🚫';
  if (key === 'shelter') return value === 'yes' ? '🛖' : '🚫';
  if (key === 'bench') return value === 'yes' ? '🪑' : '🚫';
  if (key === 'bin') return value === 'yes' ? '🗑️' : '🚫';
  if (key === 'departures_board') return value === 'no' ? '🚫' : value === 'timetable' ? '📋' : value === 'delay' ? '⏱️' : '📟';
  if (key === 'wheelchair') return value === 'yes' ? '♿' : value === 'no' ? '🚫' : value === 'limited' ? '◐' : '♿';
  if (key === 'kerb') return value === 'raised' ? '⬆️' : value === 'no' ? '🚫' : '⬇️';
  if (key === 'smoothness') return '🪨';
  if (key === 'direction') return value === 'forward' ? '➡️' : value === 'backward' ? '⬅️' : '↔️';
  if (key === 'oneway') return value === 'yes' ? '➡️' : value === '-1' ? '⬅️' : '↔️';
  if (key === 'surface') return value === 'asphalt' ? '⬛' : value === 'paving_stones' ? '🧱' : value === 'gravel' ? '🪨' : value === 'grass' ? '🌱' : value === 'wood' ? '🪵' : '🪨';
  if (key === 'crossing:markings') return value === 'zebra' ? '🦓' : value === 'none' ? '🚫' : value === 'ladder' ? '🪜' : '⚪';
  if (key === 'crossing:signals') return value === 'yes' ? '🚦' : '🚶';
  if (key === 'lanes') return '🛣️';
  if (key === 'lit') return value === 'no' ? '🌑' : '💡';
  if (key === 'traffic_calming') return value === 'table' ? '🟨' : value === 'cushion' ? '🟧' : value === 'chicane' ? '↩️' : value === 'choker' ? '⏩' : '⛰️';
  if (key === 'building') return '🏠';
  if (key === 'leisure') return value === 'picnic_table' ? '🧺' : value === 'fitness_station' ? '🏋️' : value === 'dog_park' ? '🐕' : value === 'sports_centre' ? '🏟️' : value === 'park' ? '🏞️' : value === 'playground' ? '🛝' : '🌳';
  if (key === 'amenity') return value === 'bench' ? '🪑' : value === 'waste_basket' ? '🗑️' : value === 'parking' ? '🅿️' : value === 'cafe' ? '☕' : value === 'restaurant' ? '🍽️' : value === 'toilets' ? '🚻' : value === 'drinking_water' ? '🚰' : value === 'fountain' ? '⛲' : value === 'post_box' ? '📮' : value === 'bicycle_parking' ? '🚲' : value === 'school' ? '🏫' : value === 'pharmacy' ? '💊' : value === 'bank' ? '🏦' : value === 'recycling' ? '♻️' : value === 'shelter' ? '⛺' : '🏙️';
  if (key === 'traffic_calming') return value === 'table' ? '🟨' : '⛰️';
  if (key === 'highway') {
    if (value === 'crossing') return '🚶';
    if (value === 'traffic_signals') return '🚦';
    if (value === 'stop') return '🛑';
    if (value === 'give_way') return '🔻';
    if (value === 'street_lamp') return '💡';
    if (value === 'bus_stop') return '🚌';
    return '🛣️';
  }
  if (key === 'natural') return value === 'tree' ? '🌳' : value === 'tree_row' ? '🌲' : value === 'water' ? '💧' : '🌿';
  if (key === 'landuse') return value === 'residential' ? '🏘️' : value === 'farmland' ? '🌾' : '🌱';
  if (key === 'building') return '🏠';
  if (key === 'leisure') return value === 'playground' ? '🛝' : '🏞️';
  if (key === 'barrier') return '🚧';
  if (key === 'waterway') return '💧';
  if (key === 'railway') return '🚆';
  if (key === 'amenity') return value === 'bench' ? '🪑' : value === 'waste_basket' ? '🗑️' : value === 'parking' ? '🅿️' : '🏙️';
  if (key === 'traffic_sign') return '⚠️';
  if (key === 'maxspeed') return '🔢';
  return '🔖';
}

export function colorForTags(geom: GeomKind, tags: Record<string, string>): string {
  const preset = findMatchingPreset(geom, tags);
  if (preset) return preset.color;
  if (tags.building) return '#93a4c3';
  if (tags.natural === 'water' || tags.waterway) return '#38bdf8';
  if (tags.landuse === 'residential') return '#a8a29e';
  if (tags.natural || tags.landuse || tags.leisure || tags.barrier === 'hedge') return '#22c55e';
  if (tags.highway) return tags.highway === 'footway' || tags.highway === 'path' ? '#fde047' : '#e2e8f0';
  if (tags.railway) return '#9ca3af';
  if (tags.amenity) return '#38bdf8';
  return '#cbd5e1';
}

/** Описание тега для инфо-карточки кольцевого меню. */
export function describeTag(key: string, value: string): string {
  const p = PRESETS.find((item) => item.tags[key] === value);
  return p ? p.label : key + ' = ' + value;
}
