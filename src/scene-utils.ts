import { Box3, Group, LoopOnce, Mesh, Raycaster, Vector2, Vector3, type PerspectiveCamera, type AnimationClip, type AnimationMixer, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function loadExhibits(urls: string[], signal: AbortSignal) {
  signal.throwIfAborted();
  const loader = new GLTFLoader();
  const results = await Promise.allSettled(urls.map(url => loader.loadAsync(url)));
  const group = new Group();
  const assets = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  for (const asset of assets) group.add(asset.scene);
  const failure = results.find(result => result.status === 'rejected');
  if (failure || signal.aborted) {
    disposeModel(group);
    signal.throwIfAborted();
    throw failure?.reason;
  }
  return { group, assets };
}

export function oneShot(mixer: AnimationMixer, clips: AnimationClip[], name: string) {
  const clip = clips.find(item => item.name === name);
  if (!clip) throw new Error(`В модели отсутствует анимация ${name}`);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  return action;
}

export function findNode(root: Object3D, name: string) {
  const normalize = (value: string) => value.replace(/[\s_]/g, '');
  let match: Object3D | undefined;
  root.traverse(node => {
    if (normalize(node.name) === normalize(name)) match = node;
  });
  if (!match) throw new Error(`Узел 3D-модели отсутствует: ${name}`);
  return match;
}

export function disposeModel(root: Object3D) {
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

export type TouchPoint = { x: number; y: number };

export function createPartPicker(host: HTMLElement, camera: PerspectiveCamera, scene: Object3D) {
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const center = new Vector3();
  const bounds = new Box3();
  return function pick<T>(point: TouchPoint, parts: readonly (readonly [T, Object3D])[]) {
    const rect = host.getBoundingClientRect();
    pointer.set((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    let picked: T | null = null;
    let depth = Infinity;
    for (const [part, object] of parts) {
      const hit = raycaster.intersectObject(object, true)[0];
      if (hit && hit.distance < depth) {
        picked = part;
        depth = hit.distance;
      }
    }
    if (picked !== null) return picked;

    // Give small folded parts a touch target even when their silhouette is nearly edge-on.
    let distance = 32;
    for (const [part, object] of parts) {
      bounds.setFromObject(object).getCenter(center).project(camera);
      const pixels = Math.hypot((center.x - pointer.x) * rect.width / 2, (center.y - pointer.y) * rect.height / 2);
      if (center.z >= -1 && center.z <= 1 && pixels < distance) {
        picked = part;
        distance = pixels;
      }
    }
    return picked;
  };
}
