import * as THREE from 'three';
import { buildSharedTramNetwork } from './sim/network';
import { buildSharedWorldAsync } from './render/worldBuilder';
import { createTextureLibrary } from './render/textures';
import { buildTrolleybus } from './render/trolleyBuilder';
import {
  buildTb1Points,
  buildTb7Points,
  buildTrolleyTrack,
  nearestS,
  tb7SurfaceOf,
  TB1_STOPS,
  TB7_STOPS,
  TB24_POINTS,
  TB24_STOPS,
  type TrolleyStopDef,
} from './sim/trolleyRoutes';
import { buildTb7RoadRibbon, buildTb7TurnPlatform } from './render/trolleyRoad';
import { createTrolleyDrive } from './sim/trolleyDrive';
import { buildTrolleyOverhead, trackTrolleyPole } from './render/trolleyOverhead';

/** Standalone trolleybus page (route 24): city world + one trolleybus driving the loop. */
const canvas = document.createElement('canvas');
document.body.prepend(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9ec0dc');
scene.fog = new THREE.Fog('#9ec0dc', 900, 2600);
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 6000);
scene.add(new THREE.HemisphereLight('#dfeaf5', '#5a5e4a', 0.9));
const sun = new THREE.DirectionalLight('#fff3dc', 1.1);
sun.position.set(400, 700, 300);
sun.castShadow = true;
scene.add(sun);

const loadingEl = document.getElementById('loading') as HTMLDivElement;
const speedEl = document.getElementById('speed') as HTMLSpanElement;
const stopEl = document.getElementById('stop') as HTMLSpanElement;

async function boot(): Promise<void> {
  const tex = createTextureLibrary(renderer);
  const network = buildSharedTramNetwork();
  const world = await buildSharedWorldAsync(network.bundles, tex, undefined, [], network);
  scene.add(world.root);

  // ?route=tb1 city ring, ?route=tb7 temple road, default is route 24 (airport)
  const routeParam = new URLSearchParams(window.location.search).get('route');
  const isTb1 = routeParam === 'tb1';
  const isTb7 = routeParam === 'tb7';
  const routeStops: TrolleyStopDef[] = isTb1 ? TB1_STOPS : isTb7 ? TB7_STOPS : TB24_STOPS;
  const track = isTb7
    ? buildTrolleyTrack(buildTb7Points(network.edgeList), 'route31', tb7SurfaceOf)
    : buildTrolleyTrack(isTb1 ? buildTb1Points(network.edgeList) : TB24_POINTS);
  if (isTb7) scene.add(buildTb7RoadRibbon(network.edgeList, track));
  if (isTb7) scene.add(buildTb7TurnPlatform());
  const stops = routeStops.map((st) => ({ s: nearestS(track, st.x, st.z).s, dwellSec: 15 }));
  const drive = createTrolleyDrive(track, stops, stops[0].s);

  const overhead = buildTrolleyOverhead(track);
  scene.add(overhead.root);

  const rig = buildTrolleybus('trp03');
  scene.add(rig.root);

  const fwd = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  let last = performance.now();

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    drive.step(dt);

    const smp = track.sample(drive.s);
    const ahead = track.sample(drive.s + 1.5);
    pos.copy(smp.basePos);
    fwd.subVectors(ahead.basePos, smp.basePos).setY(0).normalize();
    rig.root.position.set(pos.x, pos.y - 0.07, pos.z);
    // Model faces local -Z: rotate so that -Z points along the road direction
    rig.root.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
    const spin = -(drive.speedMs * dt) / rig.wheelRadius;
    for (const w of rig.wheels) w.rotation.x += spin;

    // Trolley poles follow the contact pair: left pole -> left wire, right pole -> right wire
    rig.root.updateMatrixWorld(true);
    rig.collectors.forEach((col, i) => {
      // Car faces -Z, so a point at local z lies (-z) metres ahead of the car's centre on the track
      trackTrolleyPole(col, overhead, drive.s - col.pivot.position.z, i === 0 ? -1 : 1);
    });

    camPos.set(pos.x - fwd.x * 15, pos.y + 6.5, pos.z - fwd.z * 15);
    camera.position.lerp(camPos, Math.min(1, dt * 6));
    lookAt.set(pos.x + fwd.x * 4, pos.y + 1.5, pos.z + fwd.z * 4);
    camera.lookAt(lookAt);

    speedEl.textContent = `${Math.round(drive.speedMs * 3.6)} км/ч`;
    stopEl.textContent =
      drive.servingStop >= 0
        ? `Остановка: ${routeStops[drive.servingStop].name}`
        : `Следующая: ${routeStops[drive.nextStop % routeStops.length].name}`;
    renderer.render(scene, camera);
  };
  camera.position.set(pos0().x, 10, pos0().z);
  requestAnimationFrame(frame);
  loadingEl.remove();

  function pos0(): THREE.Vector3 {
    return track.sample(stops[0].s).basePos.clone();
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

boot().catch((err) => {
  loadingEl.textContent = `Ошибка: ${String(err)}`;
  console.error(err);
});
