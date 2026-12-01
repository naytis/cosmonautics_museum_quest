import {
  AmbientLight, DirectionalLight, Group, Matrix4, PerspectiveCamera, Quaternion, Scene,
  SRGBColorSpace, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import type { StationId } from './mission';
import { createPartPicker, disposeModel, type TouchPoint } from './scene-utils';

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
    filterMinCF: number;
    filterBeta: number;
    onUpdate(update: TrackingUpdate): void;
  }) => MindController;
};

const placements: { id: StationId; scale: number; lift: number }[] = [
  { id: 'satellite', scale: .13, lift: .115 },
  { id: 'capsule', scale: .255, lift: .015 },
  { id: 'star-map', scale: 1.5 / 2.58, lift: -.02 / 2.58 },
];

type Frame = (dt: number, visible: boolean) => void;
export type { TouchPoint } from './scene-utils';
export type ArSession = {
  camera: PerspectiveCamera;
  mount(id: StationId, content: Group, frame: Frame): void;
  pick<T>(point: TouchPoint, parts: readonly (readonly [T, Object3D])[]): T | null;
};

type Target = {
  id: StationId;
  scale: number;
  lift: number;
  group: Group;
  offset: Matrix4;
  targetPosition: Vector3;
  targetRotation: Quaternion;
  tracked: boolean;
  frame?: Frame;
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
  renderer.shadowMap.enabled = true;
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
  const ambient = new AmbientLight(0xd0e0ff, 1.85);
  scene.add(key, fill, ambient);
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
    return {
      ...placement, group, offset: new Matrix4(),
      targetPosition: new Vector3(), targetRotation: new Quaternion(), tracked: false,
    };
  });
  let active: Target | undefined;

  const projection = new Matrix4();
  const fit = new Matrix4();
  const trackedPose = new Matrix4();
  const filteredScale = new Vector3();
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
    const satelliteLitBySun = next?.id === 'satellite';
    key.intensity = satelliteLitBySun ? .35 : 2.5;
    fill.intensity = satelliteLitBySun ? .4 : 1.45;
    ambient.intensity = satelliteLitBySun ? .75 : 1.85;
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
      inputWidth, inputHeight, maxTrack: 1, warmupTolerance: 4, missTolerance: 5,
      filterMinCF: .0008, filterBeta: .02,
      onUpdate(update) {
        if (disposed || update.type !== 'updateMatrix') return;
        const anchor = anchors[update.targetIndex];
        if (!anchor) return;
        const wasTracked = anchor.tracked;
        anchor.tracked = update.worldMatrix !== null;
        if (update.worldMatrix) {
          trackedPose.fromArray(update.worldMatrix).multiply(anchor.offset);
          // MindAR filters the matrix elements independently. Keep the marker scale fixed and smooth a rigid pose.
          trackedPose.decompose(anchor.targetPosition, anchor.targetRotation, filteredScale);
          anchor.targetRotation.normalize();
          if (!wasTracked) {
            anchor.group.position.copy(anchor.targetPosition);
            anchor.group.quaternion.copy(anchor.targetRotation);
            anchor.group.updateMatrix();
          }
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
      anchor.offset.makeTranslation(width / 2, height / 2, 0);
      anchor.group.scale.setScalar(width);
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
      if (active) {
        const blend = 1 - Math.exp(-dt / .10);
        active.group.position.lerp(active.targetPosition, blend);
        active.group.quaternion.slerp(active.targetRotation, blend);
        active.group.updateMatrix();
        active.frame?.(dt, true);
      }
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(render);
    }
    frameId = requestAnimationFrame(render);
    const pick = createPartPicker(host, camera, scene);
    return {
      camera,
      mount(id, content, frame) {
        signal.throwIfAborted();
        const anchor = anchors.find(item => item.id === id);
        if (!anchor || anchor.frame) throw new Error(`Станция уже подключена или отсутствует: ${id}`);
        content.position.z = anchor.lift;
        content.rotation.x = id === 'star-map' ? 3 * Math.PI / 4 : Math.PI / 2;
        content.scale.setScalar(anchor.scale);
        anchor.group.add(content);
        anchor.frame = frame;
      },
      pick<T>(point: TouchPoint, parts: readonly (readonly [T, Object3D])[]) {
        if (!active?.frame) return null;
        return pick(point, parts);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

