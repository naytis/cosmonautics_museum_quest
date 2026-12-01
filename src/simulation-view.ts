import { AmbientLight, DirectionalLight, Group, MathUtils, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { ArSession } from './ar-view';
import type { StationId } from './mission';
import { createPartPicker, disposeModel, findNode } from './scene-utils';

const views = {
  satellite: { center: [.45, .83, 0], direction: [.08, .20, 1], width: 10, height: 4.8 },
  capsule: { center: [0, .8, 0], direction: [.24, .20, 1], width: 5.3, height: 4.25 },
  'star-map': { center: [0, 0, 0], direction: [0, 1, 0], width: 3.9, height: 3.5 },
} as const;

export function startSimulationView(host: HTMLElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.prepend(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, .1, 60);
  const key = new DirectionalLight(0xfff0df, 2.5);
  key.position.set(1, 4, 5);
  const fill = new DirectionalLight(0xc0d6ff, 1.5);
  fill.position.set(-4, 3, -1);
  scene.add(key, fill, new AmbientLight(0xd0e0ff, 1.85));
  const center = new Vector3();
  const direction = new Vector3();
  const mounts = new Map<StationId, { content: Group; frame: Parameters<ArSession['mount']>[2] }>();
  const pick = createPartPicker(host, camera, scene);
  let active: StationId = 'satellite';
  let flight: ReturnType<typeof findNode> | undefined;
  let last = performance.now();
  let frameId = 0;

  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function frame(time: number) {
    const dt = Math.min(.05, (time - last) / 1000);
    last = time;
    const { width, height } = views[active];
    if (active === 'capsule' && flight) {
      center.y = MathUtils.lerp(center.y, Math.max(.8, flight.position.y + .8), 1 - Math.exp(-7 * dt));
    }
    const verticalSpan = Math.max(height, width / camera.aspect);
    const distance = verticalSpan / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)));
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    mounts.get(active)?.frame(dt, true);
    renderer.render(scene, camera);
    frameId = requestAnimationFrame(frame);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  frameId = requestAnimationFrame(frame);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    cancelAnimationFrame(frameId);
    disposeModel(scene);
    renderer.dispose();
    renderer.domElement.remove();
  }, { once: true });

  const view: ArSession = {
    camera,
    pick,
    mount(id, content, update) {
      signal.throwIfAborted();
      if (id === 'capsule') flight = findNode(content, 'Полётный узел');
      content.visible = id === active;
      scene.add(content);
      mounts.set(id, { content, frame: update });
    },
  };
  return {
    view,
    select(id: StationId) {
      const previous = mounts.get(active);
      if (previous) {
        previous.content.visible = false;
        previous.frame(0, false);
      }
      active = id;
      const mount = mounts.get(id);
      if (mount) mount.content.visible = true;
      const { center: [x, y, z], direction: [dx, dy, dz] } = views[id];
      center.set(x, y, z);
      direction.set(dx, dy, dz).normalize();
      camera.up.set(0, id === 'star-map' ? 0 : 1, id === 'star-map' ? -1 : 0);
    },
  };
}
