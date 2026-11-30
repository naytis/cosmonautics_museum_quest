import {
  AmbientLight, AnimationMixer, DirectionalLight, Euler, Group, LoopOnce, MathUtils, OrthographicCamera,
  PerspectiveCamera, Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
  type AnimationAction,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeModel, findNode } from './scene-utils';
import capsuleUrl from './media/capsule.glb?url';
import chartUrl from './media/star-map.glb?url';

type Frame = (dt: number, aspect: number) => void;
type RenderCamera = OrthographicCamera | PerspectiveCamera;

async function openModel(host: HTMLElement, label: string, url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', label);
  host.prepend(renderer.domElement);
  const scene = new Scene();
  const models = new Group();
  const key = new DirectionalLight(0xfff0df, 2.5);
  key.position.set(1, 4, 5);
  const fill = new DirectionalLight(0xa6c8ff, 1.45);
  fill.position.set(-4, 3, -1);
  scene.add(models, key, fill, new AmbientLight(0xd0e0ff, 1.85));
  let aspect = 1;
  let frameId = 0;
  let disposed = false;
  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    aspect = width / height;
    renderer.setSize(width, height, false);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    cancelAnimationFrame(frameId);
    observer.disconnect();
    disposeModel(models);
    renderer.dispose();
    renderer.domElement.remove();
  }
  signal.addEventListener('abort', dispose, { once: true });

  try {
    const model = await new GLTFLoader().loadAsync(url);
    if (signal.aborted) {
      disposeModel(model.scene);
      signal.throwIfAborted();
    }
    models.add(model.scene);
    const mixer = new AnimationMixer(model.scene);
    return {
      model: model.scene,
      dispose,
      action(name: string) {
        const clip = model.animations.find(item => item.name === name);
        if (!clip) throw new Error(`В модели отсутствует анимация ${name}`);
        const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
        return action;
      },
      onFinished(handler: (action: AnimationAction) => void) {
        mixer.addEventListener('finished', ({ action }) => handler(action));
      },
      run(camera: RenderCamera, update: Frame) {
        let last = performance.now();
        function frame(time: number) {
          const dt = Math.min(.05, (time - last) / 1000);
          last = time;
          mixer.update(dt);
          update(dt, aspect);
          renderer.render(scene, camera);
          frameId = requestAnimationFrame(frame);
        }
        frameId = requestAnimationFrame(frame);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

type CapsuleEvents = {
  sectionReady(): void;
  descentStarted(): void;
  parachuteOpened(): void;
  touchedDown(): void;
  landed(): void;
};

export async function mountCapsule(host: HTMLElement, signal: AbortSignal, events: CapsuleEvents) {
  const view = await openModel(host, 'Трёхмерная модель спускаемой капсулы', capsuleUrl, signal);
  try {
    const explode = view.action('Capsule_Explode');
    const reassemble = view.action('Capsule_Reassemble');
    const descent = view.action('Capsule_Descent');
    const flight = findNode(view.model, 'Полётный узел');
    const parachute = findNode(view.model, 'Парашют');
    const camera = new OrthographicCamera(-2, 2, 2, -2, .1, 50);
    const target = new Vector3(0, 1.05, 0);
    const tracked = new Vector3();
    const cameraOffset = new Vector3(2.6, 2.4, 7.2);
    let vertical = 3.75;
    let current: AnimationAction | undefined;
    let flightPhase = 0;

    function play(next: AnimationAction) {
      current?.stop();
      current = next.reset().play();
    }
    view.onFinished(action => {
      if (action === explode) events.sectionReady();
      if (action === reassemble) {
        play(descent);
        events.descentStarted();
      }
      if (action === descent) events.landed();
    });
    view.run(camera, (dt, aspect) => {
      const factor = 1 - Math.exp(-7 * dt);
      if (current === descent) {
        flight.getWorldPosition(tracked);
        if (flightPhase === 0 && parachute.scale.x >= .55) {
          flightPhase = 1;
          events.parachuteOpened();
        }
        if (flightPhase === 1 && tracked.y <= -.17) {
          flightPhase = 2;
          events.touchedDown();
        }
        const canopy = MathUtils.smoothstep(parachute.scale.x, .09, .85);
        tracked.y += 1.12 + canopy * .83;
        tracked.x = tracked.x * .64 + descent.time / descent.getClip().duration * .18;
        target.lerp(tracked, factor);
        vertical = MathUtils.lerp(vertical, 3.85 + canopy * 1.42, factor);
      }
      const horizontal = Math.max(vertical * aspect, 3.15);
      camera.left = -horizontal / 2;
      camera.right = horizontal / 2;
      camera.top = horizontal / aspect / 2;
      camera.bottom = -camera.top;
      camera.position.copy(target).add(cameraOffset);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
    });
    return { showSection: () => play(explode), startDescent: () => play(reassemble) };
  } catch (error) {
    view.dispose();
    throw error;
  }
}

const startRotation = { horizontal: .47, vertical: -.31 };
const alignmentTolerance = .035;
const holdSeconds = .65;
type ChartEvents = {
  matched(count: number): void;
  revealStarted(): void;
  revealed(): void;
};

export async function mountStarMap(host: HTMLElement, signal: AbortSignal, events: ChartEvents) {
  const view = await openModel(host, 'Звёздная карта с четырьмя опорными звёздами', chartUrl, signal);
  try {
    const reveal = view.action('StarMap_CourseReveal');
    const reference = findNode(view.model, 'Ракурс совмещения');
    const starField = findNode(view.model, 'Объёмное звёздное поле');
    const pairs = [1, 2, 3, 4].map(number => ({
      guide: findNode(view.model, `Метка ${number}`),
      star: findNode(view.model, `Опорная звезда ${number}`),
      billboard: findNode(view.model, `Контур к камере ${number}`),
    }));
    const camera = new PerspectiveCamera(38, 1, .1, 30);
    camera.up.set(0, 0, -1);
    reference.getWorldPosition(camera.position);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const parentRotation = new Quaternion();
    const guidePosition = new Vector3();
    const starPosition = new Vector3();
    const rotation = { ...startRotation };
    const fieldRotation = new Euler(0, 0, 0, 'ZXY');
    let reported = -1;
    let hold = 0;
    let solved = false;
    view.onFinished(action => { if (action === reveal) events.revealed(); });
    view.run(camera, (dt, aspect) => {
      if (solved) {
        const smoothing = Math.exp(-13 * dt);
        rotation.horizontal *= smoothing;
        rotation.vertical *= smoothing;
      }
      fieldRotation.set(rotation.vertical, 0, rotation.horizontal);
      starField.quaternion.setFromEuler(fieldRotation);
      camera.aspect = aspect;
      camera.fov = aspect < 1.25 ? 41 : 34;
      camera.updateProjectionMatrix();
      let matches = 0;
      for (const { billboard, guide, star } of pairs) {
        star.getWorldQuaternion(parentRotation).invert();
        // The glTF marker's plane is XZ, so use camera up for its normal and screen down for +Z.
        billboard.quaternion.copy(parentRotation).multiply(camera.quaternion).multiply(chartBillboardBasis);
        if (solved) continue;
        guide.getWorldPosition(guidePosition).project(camera);
        star.getWorldPosition(starPosition).project(camera);
        if (Math.hypot((guidePosition.x - starPosition.x) * aspect, guidePosition.y - starPosition.y)
          <= alignmentTolerance) matches++;
      }
      if (solved) return;
      if (matches !== reported) {
        reported = matches;
        events.matched(matches);
      }
      hold = matches === pairs.length ? hold + dt : 0;
      if (hold >= holdSeconds) {
        solved = true;
        events.revealStarted();
        reveal.reset().play();
      }
    });
    return {
      rotate(dx: number, dy: number) {
        if (solved) return;
        rotation.horizontal = MathUtils.clamp(rotation.horizontal + dx, -.8, .8);
        rotation.vertical = MathUtils.clamp(rotation.vertical + dy, -.65, .65);
      },
      reset() {
        if (!solved) Object.assign(rotation, startRotation);
      },
    };
  } catch (error) {
    view.dispose();
    throw error;
  }
}

const chartBillboardBasis = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
