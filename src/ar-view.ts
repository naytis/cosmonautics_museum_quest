import {
  AmbientLight, Box3, DirectionalLight, Group, MathUtils, Matrix4, PerspectiveCamera, Raycaster, Scene,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import type { StationId } from './mission';
import { disposeModel } from './scene-utils';

type TrackingUpdate =
  | { type: 'updateMatrix'; targetIndex: number; worldMatrix: number[] | null }
  | { type: 'processDone' };

type MindController = {
  addImageTargetsFromBuffer(buffer: ArrayBuffer): { dimensions: [number, number][] };
  getProjectionMatrix(): number[];
  dummyRun(video: HTMLVideoElement): void;
  processVideo(video: HTMLVideoElement): void;
  dispose(): void;
};

type BrowserMindAR = {
  C: new (options: {
    inputWidth: number;
    inputHeight: number;
    maxTrack: number;
    warmupTolerance: number;
    missTolerance: number;
    onUpdate(update: TrackingUpdate): void;
  }) => MindController;
};

const placements: { id: StationId; scale: number; lift: number }[] = [
  { id: 'satellite', scale: .13, lift: .115 },
  { id: 'capsule', scale: .17, lift: .015 },
  { id: 'star-map', scale: 1 / 2.58, lift: -.02 / 2.58 },
];

type Frame = (dt: number, visible: boolean) => void;
export type TouchPoint = { x: number; y: number };
export type ArSession = {
  camera: PerspectiveCamera;
  mount(id: StationId, content: Group, frame: Frame): void;
  pick<T>(point: TouchPoint, parts: readonly (readonly [T, Object3D])[]): T | null;
  zoom(factor: number): void;
};

type Target = {
  id: StationId;
  scale: number;
  lift: number;
  group: Group;
  offset: Matrix4;
  tracked: boolean;
  frame?: Frame;
  content?: Group;
};

export async function startArSession(
  host: HTMLElement, signal: AbortSignal, targetChanged: (id: StationId | null) => void,
): Promise<ArSession> {
  signal.throwIfAborted();
  if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Для камеры открой сайт по HTTPS в обычном браузере.');
  }
  const base = new URL(import.meta.env.BASE_URL, document.baseURI);
  const engineUrl = new URL('vendor/mindar/controller-mGt1s8dJ.js', base).href;
  const targetUrl = new URL('ar/targets.mind', base);
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.prepend(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const key = new DirectionalLight(0xfff0df, 2.5);
  key.position.set(1, 4, 5);
  const fill = new DirectionalLight(0xa6c8ff, 1.45);
  fill.position.set(-4, 3, -1);
  scene.add(key, fill, new AmbientLight(0xd0e0ff, 1.85));
  const video = document.createElement('video');
  video.className = 'ar-camera';
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  host.prepend(video);

  const anchors: Target[] = placements.map(placement => {
    const group = new Group();
    group.matrixAutoUpdate = false;
    group.visible = false;
    scene.add(group);
    return { ...placement, group, offset: new Matrix4(), tracked: false };
  });
  let active: Target | undefined;

  const projection = new Matrix4();
  const fit = new Matrix4();
  let controller: MindController | undefined;
  let stream: MediaStream | undefined;
  let observer: ResizeObserver | undefined;
  let disposed = false;
  let frameId = 0;

  function show(next?: Target) {
    if (active === next) return;
    if (active) {
      active.group.visible = false;
      active.frame?.(0, false);
    }
    active = next;
    if (next) next.group.visible = true;
    targetChanged(next?.id ?? null);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    observer?.disconnect();
    cancelAnimationFrame(frameId);
    video.removeEventListener('resize', fitCamera);
    controller?.dispose();
    for (const track of stream?.getTracks() ?? []) track.stop();
    video.pause();
    video.srcObject = null;
    video.remove();
    disposeModel(scene);
    renderer.dispose();
    renderer.domElement.remove();
  }
  signal.addEventListener('abort', dispose, { once: true });

  let inputWidth = 0;
  let inputHeight = 0;
  function fitCamera() {
    if (!inputWidth || !video.videoWidth || !video.videoHeight || disposed) return;
    const ratio = video.videoWidth / video.videoHeight;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    // The video covers the viewport. Apply the same centered crop to the tracked projection.
    const frameWidth = Math.max(width, height * ratio);
    const frameHeight = Math.max(height, width / ratio);
    camera.aspect = width / height;
    video.width = video.videoWidth;
    video.height = video.videoHeight;
    camera.projectionMatrix.copy(projection);
    if (video.width === inputHeight && video.height === inputWidth && inputWidth !== inputHeight) {
      camera.projectionMatrix.elements[0] = projection.elements[5];
      camera.projectionMatrix.elements[5] = projection.elements[0];
    }
    camera.projectionMatrix.premultiply(fit.makeScale(frameWidth / width, frameHeight / height, 1));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  try {
    const [library, targets, cameraStream] = await Promise.all([
      import(/* @vite-ignore */ engineUrl) as Promise<BrowserMindAR>,
      fetch(targetUrl, { signal }).then(response => {
        if (!response.ok) throw new Error('Не удалось загрузить файл мишеней.');
        return response.arrayBuffer();
      }),
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 }, height: { ideal: 720 } },
      }).then(value => {
        if (disposed) {
          for (const track of value.getTracks()) track.stop();
          throw new DOMException('Станция закрыта', 'AbortError');
        }
        stream = value;
        return value;
      }),
    ]);
    signal.throwIfAborted();
    video.srcObject = cameraStream;
    await video.play();
    signal.throwIfAborted();
    inputWidth = video.videoWidth;
    inputHeight = video.videoHeight;
    if (!inputWidth || !inputHeight) throw new Error('Камера не передаёт изображение.');
    controller = new library.C({
      inputWidth, inputHeight, maxTrack: 1, warmupTolerance: 4, missTolerance: 3,
      onUpdate(update) {
        if (disposed || update.type !== 'updateMatrix') return;
        const anchor = anchors[update.targetIndex];
        if (!anchor) return;
        const wasTracked = anchor.tracked;
        anchor.tracked = update.worldMatrix !== null;
        if (update.worldMatrix) {
          anchor.group.matrix.fromArray(update.worldMatrix).multiply(anchor.offset);
          anchor.group.matrixWorldNeedsUpdate = true;
          if (!wasTracked || !active) show(anchor);
        } else if (active === anchor) {
          show();
        }
      },
    });
    const { dimensions } = controller.addImageTargetsFromBuffer(targets);
    anchors.forEach((anchor, index) => {
      const target = dimensions[index];
      if (!target) throw new Error('В наборе не хватает мишени станции.');
      const [width, height] = target;
      anchor.offset.makeScale(width, width, width).setPosition(width / 2, height / 2, 0);
    });
    projection.fromArray(controller.getProjectionMatrix());
    fitCamera();
    observer = new ResizeObserver(fitCamera);
    observer.observe(host);
    video.addEventListener('resize', fitCamera);
    controller.dummyRun(video);
    controller.processVideo(video);
    let last = performance.now();
    function render(time: number) {
      const dt = Math.min(.05, (time - last) / 1000);
      last = time;
      active?.frame?.(dt, true);
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(render);
    }
    frameId = requestAnimationFrame(render);
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const center = new Vector3();
    const bounds = new Box3();
    return {
      camera,
      mount(id, content, frame) {
        signal.throwIfAborted();
        const anchor = anchors.find(item => item.id === id);
        if (!anchor || anchor.frame) throw new Error(`Станция уже подключена или отсутствует: ${id}`);
        content.position.z = anchor.lift;
        content.rotation.x = Math.PI / 2;
        content.scale.setScalar(anchor.scale);
        anchor.group.add(content);
        anchor.content = content;
        anchor.frame = frame;
      },
      pick<T>(point: TouchPoint, parts: readonly (readonly [T, Object3D])[]) {
        if (!active?.content) return null;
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
      },
      zoom(factor) {
        if (!active?.content || !Number.isFinite(factor) || factor <= 0) return;
        const baseScale = active.scale;
        active.content.scale.setScalar(MathUtils.clamp(active.content.scale.x * factor, baseScale * .65, baseScale * 1.65));
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

