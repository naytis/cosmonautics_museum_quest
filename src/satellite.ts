import { AnimationMixer, DirectionalLight, Euler, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { ArSession, TouchPoint } from './ar-view';
import { disposeModel, findNode, loadExhibits, oneShot } from './scene-utils';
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
  pickWing(point: TouchPoint): Side | null;
};

const sides = ['left', 'right'] as const;
const degrees = Math.PI / 180;
const satelliteScale = 2;
const sunPosition = new Vector3(3.15, 2.5, -2.2);
const lightDirection = sunPosition.clone().normalize();
const chargeTolerance = Math.cos(12 * degrees);
const arSunDistance = 1.35;

export async function mountSatellite(
  ar: ArSession, signal: AbortSignal, events: Events, simulation = false,
): Promise<SatelliteControls> {
  const { group, assets: [satellite, sun] } = await loadExhibits([satelliteUrl, sunUrl], signal);
  try {
    if (!simulation) satellite.scene.scale.multiplyScalar(satelliteScale);
    sun.scene.position.copy(sunPosition);
    sun.scene.scale.setScalar(.71);
    const corona = findNode(sun.scene, 'Корона · поворот к камере');
    const pivots = {
      left: findNode(satellite.scene, 'Наведение левого крыла'),
      right: findNode(satellite.scene, 'Наведение правого крыла'),
    };
    const indicators: { level: number; material: MeshStandardMaterial }[] = [];
    const solarLight = simulation ? null : new DirectionalLight(0xffe6be, 3.2);
    if (solarLight) {
      solarLight.position.copy(sunPosition).multiplyScalar(3);
      solarLight.castShadow = true;
      solarLight.shadow.mapSize.set(512, 512);
      solarLight.shadow.bias = -.00025;
      solarLight.shadow.radius = 1.5;
      group.add(solarLight, solarLight.target);
      signal.addEventListener('abort', () => solarLight.dispose(), { once: true });
    }
    satellite.scene.traverse(node => {
      if (solarLight && node instanceof Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
      const level = Number(node.userData.chargeLedLevel);
      if (level && node instanceof Mesh && node.material instanceof MeshStandardMaterial) {
        indicators.push({ level, material: node.material });
      }
    });
    if (indicators.length !== 3) throw new Error('В спутнике отсутствуют индикаторы заряда');
    const mixer = new AnimationMixer(satellite.scene);
    const actions = {
      left: oneShot(mixer, satellite.animations, 'Satellite_DeployLeft'),
      right: oneShot(mixer, satellite.animations, 'Satellite_DeployRight'),
    };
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
    const panelNormal = new Vector3(0, 1, 0);
    const panelRotation = new Quaternion();
    const worldRotation = new Quaternion();
    const projectedSun = new Vector3();
    const shadowWorldScale = new Vector3();
    let sunDistance = arSunDistance;
    let shadowScale = 0;

    function fitShadowCamera() {
      if (!solarLight) return;
      const unit = shadowWorldScale.setFromMatrixScale(group.matrixWorld).x;
      if (Math.abs(unit - shadowScale) < .001) return;
      shadowScale = unit;
      const camera = solarLight.shadow.camera;
      camera.left = camera.bottom = -5.4 * unit;
      camera.right = camera.top = 5.4 * unit;
      camera.near = .08 * unit;
      camera.far = 26 * unit;
      camera.updateProjectionMatrix();
      solarLight.shadow.normalBias = .018 * unit;
    }

    function fitsCamera(distance: number) {
      projectedSun.copy(sunPosition).multiplyScalar(distance)
        .applyMatrix4(group.matrixWorld).project(ar.camera);
      return Math.abs(projectedSun.x) <= .72 && projectedSun.y >= -.47 && projectedSun.y <= .72
        && Math.abs(projectedSun.z) <= 1;
    }

    function fitSun(dt: number) {
      group.updateWorldMatrix(true, false);
      let limit = arSunDistance;
      if (!fitsCamera(limit)) {
        let near = .5;
        let far = limit;
        // Bring the Sun in along the same ray so that the aiming solution stays consistent.
        for (let step = 0; step < 6; step++) {
          const middle = (near + far) / 2;
          if (fitsCamera(middle)) near = middle;
          else far = middle;
        }
        limit = near;
      }
      sunDistance = Math.min(limit, sunDistance + dt);
      sun.scene.position.copy(sunPosition).multiplyScalar(sunDistance);
    }

    ar.mount('satellite', group, (dt, visible) => {
      if (!visible) return;
      mixer.update(dt);
      if (solarLight) {
        fitSun(dt);
        fitShadowCamera();
      }
      if (corona.parent) {
        corona.parent.getWorldQuaternion(worldRotation).invert();
        corona.quaternion.copy(worldRotation).multiply(ar.camera.quaternion);
      }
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
    });
    return {
      deploy(side) { actions[side].reset().play(); },
      pickWing(point) { return ar.pick(point, [['left', pivots.left], ['right', pivots.right]] as const); },
      setAim(turn, tilt) {
        panelRotation.setFromEuler(new Euler(tilt * degrees, 0, -turn * degrees, 'ZXY'));
        panelNormal.set(0, 1, 0).applyQuaternion(panelRotation);
        for (const side of sides) pivots[side].quaternion.copy(panelRotation);
      },
    };
  } catch (error) {
    disposeModel(group);
    throw error;
  }
}
