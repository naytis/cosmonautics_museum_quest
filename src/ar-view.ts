import { Group, Matrix4, type PerspectiveCamera, type Scene } from 'three';

type TrackingUpdate =
  | { type: 'updateMatrix'; targetIndex: number; worldMatrix: number[] | null }
  | { type: 'processDone' };

type MindController = {
  interestedTargetIndex: number;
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

export type TrackingOptions = {
  targetIndex: number;
  scale: number;
  lift: number;
  trackingChanged(visible: boolean): void;
};

export async function attachAr(
  host: HTMLElement, scene: Scene, camera: PerspectiveCamera, content: Group,
  signal: AbortSignal, options: TrackingOptions,
) {
  signal.throwIfAborted();
  if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Для камеры открой сайт по HTTPS в обычном браузере.');
  }
  const base = new URL(import.meta.env.BASE_URL, document.baseURI);
  const engineUrl = new URL('vendor/mindar/controller-mGt1s8dJ.js', base).href;
  const targetUrl = new URL('ar/targets.mind', base);
  const video = document.createElement('video');
  video.className = 'ar-camera';
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  host.prepend(video);

  const anchor = new Group();
  anchor.matrixAutoUpdate = false;
  anchor.visible = false;
  content.position.z = options.lift;
  content.rotation.x = Math.PI / 2;
  content.scale.setScalar(options.scale);
  anchor.add(content);
  scene.add(anchor);

  const projection = new Matrix4();
  const fit = new Matrix4();
  const markerOffset = new Matrix4();
  let controller: MindController | undefined;
  let stream: MediaStream | undefined;
  let observer: ResizeObserver | undefined;
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    observer?.disconnect();
    video.removeEventListener('resize', fitCamera);
    controller?.dispose();
    for (const track of stream?.getTracks() ?? []) track.stop();
    video.pause();
    video.srcObject = null;
    video.remove();
    anchor.removeFromParent();
  }
  signal.addEventListener('abort', dispose, { once: true });

  let inputWidth = 0;
  let inputHeight = 0;
  function fitCamera() {
    if (!inputWidth || !video.videoWidth || !video.videoHeight || disposed) return;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const ratio = video.videoWidth / video.videoHeight;
    // The video uses object-fit: contain. Scale the camera projection into the same rectangle.
    const frameWidth = Math.min(width, height * ratio);
    const frameHeight = Math.min(height, width / ratio);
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
        if (disposed || update.type !== 'updateMatrix' || update.targetIndex !== options.targetIndex) return;
        const visible = update.worldMatrix !== null;
        if (update.worldMatrix) {
          anchor.matrix.fromArray(update.worldMatrix).multiply(markerOffset);
          anchor.matrixWorldNeedsUpdate = true;
        }
        if (anchor.visible !== visible) {
          anchor.visible = visible;
          options.trackingChanged(visible);
        }
      },
    });
    const { dimensions } = controller.addImageTargetsFromBuffer(targets);
    const target = dimensions[options.targetIndex];
    if (!target) throw new Error('В файле отсутствует мишень для этой станции.');
    const [width, height] = target;
    markerOffset.makeScale(width, width, width).setPosition(width / 2, height / 2, 0);
    controller.interestedTargetIndex = options.targetIndex;
    projection.fromArray(controller.getProjectionMatrix());
    fitCamera();
    observer = new ResizeObserver(fitCamera);
    observer.observe(host);
    video.addEventListener('resize', fitCamera);
    controller.dummyRun(video);
    controller.processVideo(video);
    return { get visible() { return anchor.visible; }, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

