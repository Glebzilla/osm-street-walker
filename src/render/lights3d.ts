import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl';
import type { SignalLightInfo } from './signals3d';

/**
 * 3D-светофоры: автомобильные (стойка с консолью и трёхсекционной головкой) и пешеходные
 * (стойка с двухсекционной головкой). Custom layer поверх стиля MapLibre, как человечек:
 * модель строится в метрах, масштабируется в меркаторские единицы и ставится на землю.
 * Куда смотрит светофор, задаёт вектор (fx, fz) из signals3d (X — восток, Z — север).
 */

const MAX_LIGHTS = 240;

const COLORS = {
  pole: 0x3d4757,
  poleDark: 0x2a3342,
  housing: 0x15191f,
  backplate: 0xffd23f,
  red: 0xff3b30,
  amber: 0xffb300,
  green: 0x2ee06a,
};

interface LightEntry {
  outer: THREE.Group;
  model: THREE.Group;
}

export class TrafficLights3DLayer implements CustomLayerInterface {
  readonly id = 'traffic-lights-3d';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map?: MapLibreMap;
  private camera = new THREE.Camera();
  private scene = new THREE.Scene();
  private root = new THREE.Group();
  private renderer?: THREE.WebGLRenderer;
  private origin = MercatorCoordinate.fromLngLat([49.1064, 55.7963], 0);
  private entries: LightEntry[] = [];
  private signature = '';
  private disposed = false;

  // Общие геометрии и материалы (одни на все светофоры).
  // DoubleSide: проекция кастомного слоя MapLibre отражает оси — иначе модели выглядят вывернутыми.
  private poleMat = new THREE.MeshLambertMaterial({ color: COLORS.pole, side: THREE.DoubleSide });
  private poleDarkMat = new THREE.MeshLambertMaterial({ color: COLORS.poleDark, side: THREE.DoubleSide });
  private housingMat = new THREE.MeshLambertMaterial({ color: COLORS.housing, side: THREE.DoubleSide });
  private plateMat = new THREE.MeshLambertMaterial({ color: COLORS.backplate, side: THREE.DoubleSide });
  private redMat = new THREE.MeshBasicMaterial({ color: COLORS.red, side: THREE.DoubleSide });
  private amberMat = new THREE.MeshBasicMaterial({ color: COLORS.amber, side: THREE.DoubleSide });
  private greenMat = new THREE.MeshBasicMaterial({ color: COLORS.green, side: THREE.DoubleSide });

  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private lampGeo = new THREE.CylinderGeometry(1, 1, 1, 20);
  private poleGeos = new Map<number, THREE.CylinderGeometry>();

  constructor() {
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
    this.root.name = 'traffic-lights-root';
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xe4e9f2, 2.0));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.5, 1, 0.8);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 1.0);
    fill.position.set(-0.6, 0.5, -0.9);
    this.scene.add(fill);
  }

  private cylinder(radius: number, height: number, segments = 10): THREE.CylinderGeometry {
    const key = segments * 100000 + Math.round(radius * 1000) * 100 + Math.round(height * 1000);
    let geo = this.poleGeos.get(key);
    if (!geo) {
      geo = new THREE.CylinderGeometry(radius, radius, height, segments);
      this.poleGeos.set(key, geo);
    }
    return geo;
  }

  private addBox(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): void {
    const mesh = new THREE.Mesh(this.boxGeo, mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  private addPole(parent: THREE.Object3D, radius: number, height: number): void {
    const pole = new THREE.Mesh(this.cylinder(radius, height), this.poleMat);
    pole.position.set(0, height / 2, 0);
    parent.add(pole);
    const base = new THREE.Mesh(this.cylinder(radius * 2.1, 0.3), this.poleDarkMat);
    base.position.set(0, 0.15, 0);
    parent.add(base);
  }

  /** Круглая лампа, смотрящая вперёд (+Z). */
  private addLamp(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, mat: THREE.Material): void {
    const lamp = new THREE.Mesh(this.lampGeo, mat);
    lamp.scale.set(radius, 0.035, radius);
    lamp.rotation.x = Math.PI / 2; // ось цилиндра — вдоль Z
    lamp.position.set(x, y, z);
    parent.add(lamp);
  }

  /** Автомобильный светофор: стойка, консоль над дорогой, трёхсекционная головка. */
  private buildCarSignal(local: THREE.Group): void {
    this.addPole(local, 0.085, 6.0);
    // Консоль вправо (над проезжей частью).
    const armLen = 3.3;
    const arm = new THREE.Mesh(this.cylinder(0.055, armLen, 8), this.poleMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(armLen / 2, 5.62, 0);
    local.add(arm);
    // Раскос от стойки к консоли.
    const brace = new THREE.Mesh(this.cylinder(0.035, 1.2, 6), this.poleMat);
    brace.rotation.z = -Math.PI / 4;
    brace.position.set(0.42, 5.2, 0);
    local.add(brace);

    const head = new THREE.Group();
    head.position.set(2.9, 4.78, 0);
    local.add(head);
    // Жёлтая подложка и чёрный корпус.
    this.addBox(head, 0.62, 1.42, 0.05, 0, 0, -0.13, this.plateMat);
    this.addBox(head, 0.46, 1.24, 0.26, 0, 0, 0, this.housingMat);
    // Козырёк над головкой.
    this.addBox(head, 0.54, 0.05, 0.36, 0, 0.65, 0.1, this.housingMat);
    // Три лампы: красная, жёлтая, зелёная.
    this.addLamp(head, 0, 0.39, 0.135, 0.155, this.redMat);
    this.addLamp(head, 0, 0, 0.135, 0.155, this.amberMat);
    this.addLamp(head, 0, -0.39, 0.135, 0.155, this.greenMat);
    // Подвес головки к консоли.
    this.addBox(head, 0.08, 0.32, 0.08, 0, 0.82, 0, this.poleDarkMat);
    // Небольшая пешеходная секция на стойке.
    const ped = new THREE.Group();
    ped.position.set(0, 2.9, 0.12);
    local.add(ped);
    this.addBox(ped, 0.44, 0.86, 0.05, 0, 0, -0.1, this.plateMat);
    this.addBox(ped, 0.34, 0.74, 0.22, 0, 0, 0, this.housingMat);
    this.addLamp(ped, 0, 0.17, 0.115, 0.115, this.redMat);
    this.addLamp(ped, 0, -0.17, 0.115, 0.115, this.greenMat);
  }

  /** Пешеходный светофор: невысокая стойка с двухсекционной головкой. */
  private buildPedSignal(local: THREE.Group): void {
    this.addPole(local, 0.06, 3.7);
    const head = new THREE.Group();
    head.position.set(0, 3.15, 0.1);
    local.add(head);
    this.addBox(head, 0.52, 0.98, 0.05, 0, 0, -0.12, this.plateMat);
    this.addBox(head, 0.4, 0.84, 0.24, 0, 0, 0, this.housingMat);
    this.addBox(head, 0.46, 0.05, 0.32, 0, 0.44, 0.08, this.housingMat);
    this.addLamp(head, 0, 0.19, 0.125, 0.13, this.redMat);
    this.addLamp(head, 0, -0.19, 0.125, 0.13, this.greenMat);
  }

  setLights(lights: SignalLightInfo[]): void {
    const list = lights.slice(0, MAX_LIGHTS);
    const signature = list
      .map((l) => l.kind + ':' + l.lon.toFixed(6) + ',' + l.lat.toFixed(6) + ',' + Math.atan2(l.fx, l.fz).toFixed(3))
      .join('|');
    if (signature === this.signature) return;
    this.signature = signature;
    for (const entry of this.entries) this.root.remove(entry.outer);
    this.entries = [];
    for (const light of list) {
      const outer = new THREE.Group();
      const model = new THREE.Group();
      model.rotation.x = Math.PI / 2;
      const local = new THREE.Group();
      // +Z модели смотрит вдоль (fx, fz): X — восток, Z — север.
      local.rotation.y = Math.atan2(light.fx, light.fz);
      model.add(local);
      outer.add(model);
      if (light.kind === 'ped') this.buildPedSignal(local);
      else this.buildCarSignal(local);
      outer.userData.light = light;
      this.root.add(outer);
      this.entries.push({ outer, model });
    }
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.disposed = false;
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
    map.on('resize', this.resize);
  }

  onRemove(): void {
    this.map?.off('resize', this.resize);
    this.renderer?.dispose();
    this.renderer = undefined;
  }

  private resize = (): void => {
    this.map?.triggerRepaint();
  };

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.map || this.disposed || this.entries.length === 0) return;
    // Локальный origin в центре вида — меньше ошибка float32.
    const center = this.map.getCenter();
    this.origin = MercatorCoordinate.fromLngLat([center.lng, center.lat], 0);
    for (const entry of this.entries) {
      const light = entry.outer.userData.light as SignalLightInfo;
      const merc = MercatorCoordinate.fromLngLat([light.lon, light.lat], 0);
      const unit = merc.meterInMercatorCoordinateUnits();
      entry.model.scale.setScalar(unit);
      entry.outer.position.set(merc.x - this.origin.x, merc.y - this.origin.y, 0);
    }
    const projection = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix);
    const translation = new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, this.origin.z);
    const viewProjection = projection.multiply(translation);
    this.camera.projectionMatrix.copy(viewProjection);
    this.camera.projectionMatrixInverse.copy(viewProjection).invert();
    this.camera.matrixWorld.identity();
    this.camera.matrixWorldInverse.identity();
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
