import {
  AmbientLight, AnimationMixer, DirectionalLight, Euler, Group, LoopOnce, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
  type AnimationAction, type Material, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import satelliteUrl from './media/satellite.glb?url';
import sunUrl from './media/sun.glb?url';

type Side = 'left' | 'right';
type Events = {
  wingOpened(side: Side, bothOpen: boolean): void;
  chargeChanged(value: number): void;
};

export type SatelliteControls = {
  deploy(side: Side): void;
  setAim(turn: number, tilt: number): void;
};

const sides = ['left', 'right'] as const;
const degrees = Math.PI / 180;
const sunPosition = new Vector3(3.15, 2.50, -2.2);
const lightDirection = sunPosition.clone().normalize();
const chargeTolerance = Math.cos(7 * degrees);

function findNode(root: Object3D, name: string) {
  const normalize = (value: string) => value.replace(/[\s_]/g, '');
  let match: Object3D | undefined;
  root.traverse(node => {
    if (normalize(node.name) === normalize(name)) match = node;
  });
  if (!match) throw new Error(`Узел 3D-модели отсутствует: ${name}`);
  return match;
}

function disposeModel(root: Object3D) {
  const materials = new Set<Material>();
  const geometries = new Set<Mesh['geometry']>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value?.isTexture) value.dispose();
    }
    material.dispose();
  }
}

export async function mountSatellite(host: HTMLDivElement, signal: AbortSignal, events: Events): Promise<SatelliteControls> {
  const stage = new Scene();
  const camera = new PerspectiveCamera(38, 1, .1, 60);
  camera.position.set(1.05, 2.8, 12.7);
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.domElement.setAttribute('aria-label', 'Интерактивная 3D-сцена спутника и Солнца');
  renderer.domElement.setAttribute('role', 'img');
  host.prepend(renderer.domElement);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(.85, .90, 0);
  orbit.enableDamping = true;
  orbit.enablePan = false;
  orbit.enableZoom = false;
  orbit.minAzimuthAngle = -.45;
  orbit.maxAzimuthAngle = .50;
  orbit.minPolarAngle = .94;
  orbit.maxPolarAngle = 1.52;
  const sunLight = new DirectionalLight(0xffdfae, 2.3);
  sunLight.position.copy(sunPosition);
  const fill = new DirectionalLight(0xb9d3ff, 2);
  fill.position.set(-2, 4, 6);
  stage.add(new AmbientLight(0xafc5ed, 1.35), fill, sunLight);

  const exhibits = new Group();
  stage.add(exhibits);
  let upcomingFrame = 0;
  const resize = new ResizeObserver(() => {
    const aspect = host.clientWidth / Math.max(1, host.clientHeight);
    camera.aspect = aspect;
    camera.fov = aspect < 1.5 ? 41 : 28;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight, false);
  });
  resize.observe(host);
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(upcomingFrame);
    resize.disconnect();
    orbit.dispose();
    disposeModel(exhibits);
    renderer.dispose();
    renderer.domElement.remove();
  }
  signal.addEventListener('abort', dispose, { once: true });

  try {
    const loader = new GLTFLoader();
    const load = async (url: string) => {
      const model = await loader.loadAsync(url);
      if (disposed) {
        disposeModel(model.scene);
        throw new DOMException('Станция закрыта', 'AbortError');
      }
      exhibits.add(model.scene);
      return model;
    };
    const [satellite, sun] = await Promise.all([load(satelliteUrl), load(sunUrl)]);
    sun.scene.position.copy(sunPosition);
    sun.scene.scale.setScalar(.71);
    const corona = findNode(sun.scene, 'Корона · поворот к камере');
    const pivots = {
      left: findNode(satellite.scene, 'Наведение левого крыла'),
      right: findNode(satellite.scene, 'Наведение правого крыла'),
    };
    const indicators: { level: number; material: MeshStandardMaterial }[] = [];
    satellite.scene.traverse(node => {
      const level = Number(node.userData.chargeLedLevel);
      if (level && node instanceof Mesh && node.material instanceof MeshStandardMaterial) {
        indicators.push({ level, material: node.material });
      }
    });
    if (indicators.length !== 3) throw new Error('В спутнике отсутствуют индикаторы заряда');

    const mixer = new AnimationMixer(satellite.scene);
    const actions = Object.fromEntries(sides.map(side => {
      const name = side === 'left' ? 'Satellite_DeployLeft' : 'Satellite_DeployRight';
      const clip = satellite.animations.find(item => item.name === name);
      if (!clip) throw new Error(`Клип раскрытия отсутствует: ${name}`);
      const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      return [side, action];
    })) as Record<Side, AnimationAction>;
    const opened = new Set<Side>();
    mixer.addEventListener('finished', ({ action }) => {
      const side = sides.find(item => actions[item] === action);
      if (side) {
        opened.add(side);
        events.wingOpened(side, opened.size === 2);
      }
    });

    let charge = 0;
    let reported = -1;
    let previous = performance.now();
    const panelNormal = new Vector3(0, 1, 0);
    const panelRotation = new Quaternion();

    function tick(now: number) {
      const dt = Math.min(.05, (now - previous) / 1000);
      previous = now;
      mixer.update(dt);
      orbit.update();
      corona.quaternion.copy(camera.quaternion);
      if (opened.size === 2 && charge < 1) {
        if (panelNormal.dot(lightDirection) >= chargeTolerance) charge = Math.min(1, charge + dt / 2.4);
      }
      const value = charge === 1 ? 100 : Math.floor(charge * 100);
      if (value !== reported) {
        reported = value;
        events.chargeChanged(value);
        for (const { level, material } of indicators) {
          material.emissiveIntensity = charge >= level / 3 ? 2.4 : .045;
        }
      }
      renderer.render(stage, camera);
      upcomingFrame = requestAnimationFrame(tick);
    }

    upcomingFrame = requestAnimationFrame(tick);
    return {
      deploy(side) { actions[side].reset().play(); },
      setAim(turn, tilt) {
        panelRotation.setFromEuler(new Euler(tilt * degrees, 0, -turn * degrees, 'ZXY'));
        panelNormal.set(0, 1, 0).applyQuaternion(panelRotation);
        for (const side of sides) pivots[side].quaternion.copy(panelRotation);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
