import { AnimationMixer, Box3, Euler, Group, MathUtils, Quaternion, Sphere, Vector3, type AnimationAction } from 'three';
import type { ArSession, TouchPoint } from './ar-view';
import { disposeModel, findNode, loadExhibits, oneShot } from './scene-utils';
import capsuleUrl from './media/capsule.glb?url';
import chartUrl from './media/star-map.glb?url';

type CapsuleEvents = {
  sectionReady(): void;
  descentStarted(): void;
  parachuteOpened(): void;
  touchedDown(): void;
  landed(): void;
};

export async function mountCapsule(
  ar: ArSession, signal: AbortSignal, events: CapsuleEvents,
) {
  const { group, assets: [{ scene, animations }] } = await loadExhibits([capsuleUrl], signal);
  try {
    const mixer = new AnimationMixer(scene);
    const explode = oneShot(mixer, animations, 'Capsule_Explode');
    const reassemble = oneShot(mixer, animations, 'Capsule_Reassemble');
    const descent = oneShot(mixer, animations, 'Capsule_Descent');
    const flight = findNode(scene, 'Полётный узел');
    const parachute = findNode(scene, 'Парашют');
    const shell = findNode(scene, 'Внешний корпус');
    const insulation = findNode(scene, 'Изоляция');
    const shield = findNode(scene, 'Теплозащитный экран');
    const sectionParts = [
      { node: shell, offset: -1.42 },
      { node: shield, offset: 1.42 },
    ].map(({ node, offset }) => {
      const mount = new Group();
      node.parent?.add(mount);
      mount.add(node);
      return { node, mount, offset };
    });
    let current: AnimationAction | undefined;
    let flightPhase = 0;

    function play(next: AnimationAction) {
      current?.stop();
      current = next.reset().play();
    }
    mixer.addEventListener('finished', ({ action }) => {
      if (action === explode) events.sectionReady();
      if (action === reassemble) {
        play(descent);
        events.descentStarted();
      }
      if (action === descent) events.landed();
    });
    ar.mount('capsule', group, (dt, visible) => {
      if (!visible) return;
      mixer.update(dt);
      const opening = MathUtils.clamp(sectionParts[0].node.position.y / .68, 0, 1);
      for (const { mount, offset } of sectionParts) mount.position.x = opening * offset;
      if (current === descent) {
        if (flightPhase === 0 && parachute.scale.x >= .55) {
          flightPhase = 1;
          events.parachuteOpened();
        }
        if (flightPhase === 1 && flight.position.y <= -.17) {
          flightPhase = 2;
          events.touchedDown();
        }
      }
    });
    return {
      showSection: () => play(explode),
      startDescent: () => play(reassemble),
      pickLayer(point: TouchPoint) {
        return ar.pick(point, [['shell', shell], ['insulation', insulation], ['shield', shield]] as const);
      },
    };
  } catch (error) {
    disposeModel(group);
    throw error;
  }
}

const startRotation = { horizontal: MathUtils.degToRad(150), vertical: MathUtils.degToRad(-45) };
const holdSeconds = .55;
type ChartEvents = {
  matched(count: number): void;
  revealStarted(): void;
  revealed(): void;
};

export async function mountStarMap(
  ar: ArSession, signal: AbortSignal, events: ChartEvents, simulation = false,
) {
  const { group, assets: [{ scene, animations }] } = await loadExhibits([chartUrl], signal);
  try {
    const mixer = new AnimationMixer(scene);
    const reveal = oneShot(mixer, animations, 'StarMap_CourseReveal');
    const starField = findNode(scene, 'Объёмное звёздное поле');
    const referenceHeight = findNode(scene, 'Ракурс совмещения').position.y;
    const fieldHeight = starField.position.y;
    const bounds = new Box3();
    const sphere = new Sphere();
    const nodeCenter = new Vector3();
    const restPositions = starField.children.map(node => {
      bounds.setFromObject(node).getBoundingSphere(sphere);
      const radius = sphere.radius + sphere.center.distanceTo(node.getWorldPosition(nodeCenter));
      return { node, rest: node.position.clone(), radius };
    });
    const pairs = [1, 2, 3, 4].map(number => ({
      guide: findNode(scene, `Метка ${number}`),
      star: findNode(scene, `Опорная звезда ${number}`),
      billboard: findNode(scene, `Контур к камере ${number}`),
    }));
    const camera = ar.camera;
    const eye = new Vector3();
    const parentRotation = new Quaternion();
    const guidePosition = new Vector3();
    const starPosition = new Vector3();
    const first = new Vector3();
    const second = new Vector3();
    const rotation = { ...startRotation };
    const fieldRotation = new Euler(0, 0, 0, 'ZXY');
    const fieldInverse = new Quaternion();
    const boardNormalInField = new Vector3();
    const matchTolerance = simulation ? .065 : .085;
    const holdTolerance = simulation ? matchTolerance : .105;
    let reported = -1;
    let hold = 0;
    let solved = false;
    mixer.addEventListener('finished', ({ action }) => { if (action === reveal) events.revealed(); });
    ar.mount('star-map', group, (dt, visible) => {
      if (!visible) {
        hold = 0;
        if (!solved && reported > 0) {
          events.matched(0);
          reported = 0;
        }
        return;
      }
      mixer.update(dt);
      const planeHeight = pairs[0].guide.position.y;
      scene.worldToLocal(camera.getWorldPosition(eye));
      const distance = Math.max(2, eye.y);
      fieldRotation.set(rotation.vertical, 0, rotation.horizontal);
      starField.quaternion.setFromEuler(fieldRotation);
      fieldInverse.copy(starField.quaternion).invert();
      boardNormalInField.set(0, 1, 0).applyQuaternion(fieldInverse);
      let lift = 0;
      for (const { node, rest, radius } of restPositions) {
        // Keep each reference star on the ray through its guide at the solved rotation.
        const height = rest.y + fieldHeight;
        const original = (referenceHeight - height) / (referenceHeight - planeHeight);
        const corrected = (distance - height) / (distance - planeHeight);
        node.position.x = (rest.x + starField.position.x) * corrected / original
          + eye.x * (1 - corrected) - starField.position.x;
        node.position.z = (rest.z + starField.position.z) * corrected / original
          + eye.z * (1 - corrected) - starField.position.z;
        const bottom = fieldHeight + node.position.dot(boardNormalInField) - radius;
        lift = Math.max(lift, planeHeight + .02 - bottom);
      }
      // Lift the whole field together when a rotated star would cross the board.
      starField.position.y = fieldHeight + lift;
      pairs[0].guide.getWorldPosition(first).project(camera);
      pairs[1].guide.getWorldPosition(second).project(camera);
      const spread = Math.hypot((first.x - second.x) * camera.aspect, first.y - second.y);
      const tolerance = spread * (hold > 0 ? holdTolerance : matchTolerance);
      let matches = 0;
      for (const { billboard, guide, star } of pairs) {
        star.getWorldQuaternion(parentRotation).invert();
        // The glTF marker's plane is XZ, so use camera up for its normal and screen down for +Z.
        billboard.quaternion.copy(parentRotation).multiply(camera.quaternion).multiply(chartBillboardBasis);
        if (solved) continue;
        guide.getWorldPosition(guidePosition).project(camera);
        star.getWorldPosition(starPosition).project(camera);
        if (spread > .12 && Math.abs(guidePosition.x) < 1 && Math.abs(guidePosition.y) < 1
          && Math.hypot((guidePosition.x - starPosition.x) * camera.aspect, guidePosition.y - starPosition.y)
          <= tolerance) matches++;
      }
      if (solved) return;
      if (matches !== reported) {
        reported = matches;
        events.matched(matches);
      }
      if (matches === pairs.length) hold += dt;
      else hold = simulation ? 0 : Math.max(0, hold - dt * 2);
      if (hold >= holdSeconds) {
        solved = true;
        events.revealStarted();
        reveal.reset().play();
      }
    });
    return {
      rotate(dx: number, dy: number) {
        if (solved) return;
        rotation.horizontal += dx;
        rotation.vertical = MathUtils.clamp(rotation.vertical + dy, -.85, .85);
      },
      reset() {
        if (solved) return;
        hold = 0;
        Object.assign(rotation, startRotation);
      },
    };
  } catch (error) {
    disposeModel(group);
    throw error;
  }
}

const chartBillboardBasis = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
