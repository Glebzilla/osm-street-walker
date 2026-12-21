import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl';

export interface CharacterConfig {
  gender: 'boy' | 'girl';
  skin: string;
  arms: string;
  legs: string;
  torso: string;
  cap: string;
  hair: string;
  skirt: string;
}

export const DEFAULT_CHARACTER: CharacterConfig = {
  gender: 'boy',
  skin: '#f2c9a5',
  arms: '#f2c9a5',
  legs: '#2b4c7e',
  torso: '#e0483e',
  cap: '#ffd23f',
  hair: '#4a3728',
  skirt: '#7c3aed',
};

/** Натуральный рост: модель ~1.88 м, как у обычного человека (раньше была увеличена ×2.35). */
const CHARACTER_HEIGHT_SCALE = 1.0;

/** 3D-человечек из палочек: бегает по улице, машет руками и ногами. */
export class CharacterLayer implements CustomLayerInterface {
  readonly id = 'street-character';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map?: MapLibreMap;
  private camera = new THREE.Camera();
  private scene = new THREE.Scene();
  private root = new THREE.Group();
  private outer = new THREE.Group();
  private model = new THREE.Group();
  private local = new THREE.Group();
  private body = new THREE.Group();
  private headGroup: THREE.Group | null = null;
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private renderer?: THREE.WebGLRenderer;
  private origin = MercatorCoordinate.fromLngLat([49.1064, 55.7963], 0);
  private merc = MercatorCoordinate.fromLngLat([49.1064, 55.7963], 0);
  private headingRad = 0;
  private walkPhase = 0;
  private moving = 0;
  private jumpHeight = 0;
  private airborne = 0;
  private mats: THREE.Material[] = [];
  /** Маленький кружочек тени на земле под человечком. */
  private shadow: THREE.Mesh;
  private shadowMat: THREE.MeshBasicMaterial;

  constructor(config: CharacterConfig = DEFAULT_CHARACTER) {
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
    this.model.rotation.x = Math.PI / 2;
    this.model.add(this.local);
    this.local.add(this.body);
    this.outer.add(this.model);
    this.root.add(this.outer);
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xe4e9f2, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(0.6, 1, 1);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 1.4);
    fill.position.set(-0.5, 0.5, -1);
    this.scene.add(fill);
    // Тень: плоский тёмный круг на земле (в плоскости XY меркатора), не пишет глубину.
    // DoubleSide: в проекции кастомного слоя круг виден с обратной стороны, поэтому рисуем обе.
    this.shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 28), this.shadowMat);
    this.shadow.renderOrder = 5;
    this.shadow.frustumCulled = false;
    this.scene.add(this.shadow);
    this.buildModel(config);
  }

  private mat(color: string): THREE.MeshLambertMaterial {
    // Проекция кастомного слоя MapLibre отражает мировые оси, поэтому обычные (FrontSide) грани
    // отсекались бы как изнанка — рисуем обе стороны, как в xmas3d/amenities3d.
    const material = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
    this.mats.push(material);
    return material;
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private sphere(parent: THREE.Object3D, r: number, x: number, y: number, z: number, material: THREE.Material, sx = 1, sy = 1, sz = 1): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }

  private clearBody(): void {
    for (const child of [...this.body.children]) this.body.remove(child);
    for (const material of this.mats) material.dispose();
    this.mats = [];
    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    this.headGroup = null;
  }

  private buildModel(config: CharacterConfig): void {
    this.clearBody();
    const skin = this.mat(config.skin);
    const arms = this.mat(config.arms);
    const legs = this.mat(config.legs);
    const torso = this.mat(config.torso);
    const cap = this.mat(config.cap);
    const hair = this.mat(config.hair);
    const skirt = this.mat(config.skirt);
    const shoe = this.mat('#1f2937');
    const dark = this.mat('#111827');

    // Ноги: шарнир в бедре, качаются вперёд-назад вокруг X.
    for (const [group, side] of [[this.legL, -1], [this.legR, 1]] as Array<[THREE.Group, number]>) {
      group.position.set(side * 0.12, 0.93, 0);
      this.box(group, 0.17, 0.86, 0.2, 0, -0.43, 0, legs);
      this.box(group, 0.18, 0.12, 0.3, 0, -0.87, 0.05, shoe);
      this.body.add(group);
    }

    // Туловище.
    this.box(this.body, 0.48, 0.64, 0.28, 0, 1.22, 0, torso);
    this.box(this.body, 0.5, 0.08, 0.3, 0, 0.93, 0, dark);

    if (config.gender === 'girl') {
      const skirtMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.42, 0.42, 16, 1, true), skirt);
      skirtMesh.position.set(0, 0.84, 0);
      (skirtMesh.material as THREE.MeshLambertMaterial).side = THREE.DoubleSide;
      this.body.add(skirtMesh);
    }

    // Руки: шарнир в плече, машут в противофазе ногам.
    for (const [group, side] of [[this.armL, -1], [this.armR, 1]] as Array<[THREE.Group, number]>) {
      group.position.set(side * 0.31, 1.48, 0);
      this.box(group, 0.13, 0.62, 0.15, 0, -0.31, 0, arms);
      this.sphere(group, 0.078, 0, -0.66, 0, skin);
      this.body.add(group);
    }

    // Голова и шея — в отдельной группе с шарниром в шее (y = 1.6): в покое герой вертит головой.
    const head = new THREE.Group();
    head.position.set(0, 1.6, 0);
    this.body.add(head);
    this.headGroup = head;
    this.box(head, 0.12, 0.1, 0.12, 0, -0.03, 0, skin);
    this.sphere(head, 0.145, 0, 0.12, 0, skin, 1, 1.08, 1);
    this.sphere(head, 0.022, -0.055, 0.16, 0.128, dark);
    this.sphere(head, 0.022, 0.055, 0.16, 0.128, dark);

    if (config.gender === 'girl') {
      // У девочки кепки нет: объёмные волосы сверху и сзади, чёлка и два хвостика с бантиками
      // (цвет из настроек «кепки» используется для бантиков).
      this.sphere(head, 0.165, 0, 0.2, -0.025, hair, 1.04, 0.8, 1.06);
      this.sphere(head, 0.155, 0, 0.08, -0.06, hair, 1.08, 1.12, 0.85);
      this.box(head, 0.3, 0.07, 0.06, 0, 0.235, 0.125, hair);
      for (const side of [-1, 1]) {
        this.sphere(head, 0.07, side * 0.17, 0.05, -0.04, hair);
        this.box(head, 0.08, 0.32, 0.08, side * 0.19, -0.18, -0.04, hair);
        this.sphere(head, 0.05, side * 0.2, -0.03, -0.04, cap);
      }
    } else {
      // Кепка: козырёк вперёд (+Z) и купол.
      this.box(head, 0.34, 0.045, 0.26, 0, 0.26, 0.12, cap);
      this.sphere(head, 0.158, 0, 0.22, 0, cap, 1, 0.62, 1);
    }
  }

  setConfig(config: CharacterConfig): void {
    this.buildModel(config);
    this.map?.triggerRepaint();
  }

  setPose(lon: number, lat: number, headingRad: number, walkPhase: number, moving: boolean, jumpHeight = 0, grounded = true): void {
    this.merc = MercatorCoordinate.fromLngLat([lon, lat], 0);
    this.headingRad = headingRad;
    this.walkPhase = walkPhase;
    this.moving = moving ? 1 : 0;
    this.jumpHeight = Math.max(0, jumpHeight);
    // Плавный переход к «воздушной» позе и обратно.
    this.airborne += ((grounded ? 0 : 1) - this.airborne) * 0.28;
    // Лицо модели (+Z) смотрит в сторону движения: heading 0 — север, 90 — восток.
    // Камера вращается независимо, поэтому при движении на камеру видно лицо, а при движении от неё — спину.
    this.local.rotation.y = headingRad;
    const air = this.airborne;
    const ground = 1 - air;
    // Покой (стоим на месте): лёгкое покачивание, переминание, «дыхание», повороты головы и рук —
    // как у человечков на остановках. walkPhase в покое тоже идёт (часы анимации).
    const idleW = (1 - this.moving) * ground;
    const it = walkPhase;
    const swing = Math.sin(walkPhase) * 0.72 * this.moving * ground;
    // В воздухе: ноги разведены (одна вперёд, другая назад), руки раскинуты в стороны.
    this.legL.rotation.x = swing - 0.55 * air + Math.sin(it * 0.8) * 0.03 * idleW;
    this.legR.rotation.x = -swing + 0.45 * air - Math.sin(it * 0.8) * 0.03 * idleW;
    this.armL.rotation.x = -swing * 0.9 - 0.4 * air + Math.sin(it * 0.95) * 0.14 * idleW;
    this.armR.rotation.x = swing * 0.9 - 0.4 * air - Math.sin(it * 0.95 + 0.5) * 0.14 * idleW;
    this.armL.rotation.z = -0.8 * air - 0.05 * idleW - Math.max(0, Math.sin(it * 0.7)) * 0.06 * idleW;
    this.armR.rotation.z = 0.8 * air + 0.05 * idleW + Math.max(0, Math.sin(it * 0.7 + 2)) * 0.06 * idleW;
    // Корпус: при беге наклоняется вперёд, в покое — покачивается и «дышит».
    const stepBob = (this.moving ? Math.abs(Math.sin(walkPhase)) * 0.05 : 0) * ground;
    this.body.position.y = stepBob + Math.sin(it * 1.5) * 0.012 * idleW;
    this.body.position.x = Math.sin(it * 0.8) * 0.035 * idleW;
    this.body.rotation.y = Math.sin(it * 0.4) * 0.14 * idleW;
    this.body.rotation.z = Math.sin(it * 0.8 + 0.6) * 0.028 * idleW;
    this.body.rotation.x = this.moving * 0.12 * ground + 0.06 * air;
    if (this.headGroup) {
      this.headGroup.rotation.y = Math.sin(it * 0.7 + 1.1) * 0.5 * idleW;
      this.headGroup.rotation.x = Math.sin(it * 0.6) * 0.07 * idleW;
    }
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    map.on('resize', this.resize);
  }

  onRemove(): void {
    this.map?.off('resize', this.resize);
    this.root.clear();
    for (const material of this.mats) material.dispose();
    this.mats = [];
    this.renderer?.dispose();
  }

  private resize = (): void => {
    this.map?.triggerRepaint();
  };

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.map) return;
    const center = this.map.getCenter();
    this.origin = MercatorCoordinate.fromLngLat([center.lng, center.lat], 0);
    const unit = this.merc.meterInMercatorCoordinateUnits();
    this.model.scale.setScalar(unit * CHARACTER_HEIGHT_SCALE);
    // Прыжок: поднимаем человечка над землёй, тень остаётся на земле и чуть бледнеет.
    this.outer.position.set(this.merc.x - this.origin.x, this.merc.y - this.origin.y, (0.06 + this.jumpHeight) * unit);
    const shadowRadius = 0.4 * unit;
    this.shadow.position.set(this.merc.x - this.origin.x, this.merc.y - this.origin.y, 0.025 * unit);
    this.shadow.scale.set(shadowRadius, shadowRadius, 1);
    this.shadowMat.opacity = 0.5 * Math.max(0.3, 1 - this.jumpHeight / 5);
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
