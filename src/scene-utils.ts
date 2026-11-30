import { Mesh, type Material, type Object3D } from 'three';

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
