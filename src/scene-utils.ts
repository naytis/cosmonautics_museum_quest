import { Group, LoopOnce, Mesh, type AnimationClip, type AnimationMixer, type Material, type Object3D } from 'three';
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
