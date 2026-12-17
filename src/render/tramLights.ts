import * as THREE from 'three';
import type { HeadlightMode } from '../types';

export interface TramLightConfig {
  /** Local X coordinates of front headlamps (empty on non-lead cars) */
  headLampXs: number[];
  /** Local Y of headlamp centers */
  headLampY: number;
  /** Local Z of headlamp lens front (slightly ahead of bumper/mask) */
  headLampZ: number;
  /** Local X coordinates of rear taillights */
  tailLampXs: number[];
  /** Local Y of taillight centers */
  tailLampY: number;
  /** Local Z of taillight lens rear */
  tailLampZ: number;
  /** Beam color tint (warm tungsten for vintage, crisp neutral-cool white for LED) */
  beamColor: string;
  /** Lens halo core color */
  haloColor: string;
  /** Warm interior salon spill tint on ground beside doors/windows */
  salonSpillColor: string;
  /** Total car length for interior spill decal */
  carLength: number;
  /** Half-width of car for side spill offset */
  carHalfWidth: number;
  /** True for modern LED tram (crisp daylight running glow even in mode 0, stronger high beam) */
  isLed?: boolean;
  /** Optional local X/Y/Z of LED DRL accent halo dots */
  hasFrontCab: boolean;
  hasRearEnd: boolean;
  isPlayer: boolean;
}

export interface TramLightRig {
  /** Dynamic root group (tagged userData.noMerge = true so static batcher skips it!) */
  root: THREE.Group;
  config: TramLightConfig;
  mainSpot?: THREE.SpotLight;
  mainTarget?: THREE.Object3D;
  fillSpot?: THREE.SpotLight;
  fillTarget?: THREE.Object3D;
  salonLight?: THREE.PointLight;
  /** Inner hot volumetric beam shafts (per headlamp) */
  innerBeams: THREE.Mesh[];
  /** Outer wide scatter volumetric beam sheaths (per headlamp) */
  outerBeams: THREE.Mesh[];
  /** Soft projected forward headlight pool on the ground */
  frontPool?: THREE.Mesh;
  /** Soft rear crimson taillight/brake spill pool on the ground */
  rearPool?: THREE.Mesh;
  /** Warm interior spill strip along both flanks of the car */
  salonPools: THREE.Mesh[];
  /** Billboard lens bloom halos for headlamps */
  headHalos: THREE.Sprite[];
  /** Billboard lens bloom halos for taillights */
  tailHalos: THREE.Sprite[];
  /** Owned non-shared materials for disposal */
  mats: THREE.Material[];
  /** Owned geometries for disposal */
  geos: THREE.BufferGeometry[];
  /** Smoothed lateral curve-aim offset for mainSpot */
  smoothAimX: number;
  dispose: () => void;
}

interface SharedLightTextures {
  beamAlpha: THREE.CanvasTexture;
  halo: THREE.CanvasTexture;
  frontPool: THREE.CanvasTexture;
  rearPool: THREE.CanvasTexture;
  salonPool: THREE.CanvasTexture;
}

let _sharedTex: SharedLightTextures | null = null;

function makeOffscreenCanvas(w: number, h: number): [HTMLCanvasElement | null, CanvasRenderingContext2D | null] {
  if (typeof document === 'undefined') return [null, null];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function makeDummyTex(): THREE.CanvasTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const t = new THREE.DataTexture(data, 1, 1);
  t.needsUpdate = true;
  (t as unknown as { userData: Record<string, unknown> }).userData = { shared: true };
  return t as unknown as THREE.CanvasTexture;
}

function getSharedLightTextures(): SharedLightTextures {
  if (_sharedTex) return _sharedTex;

  // 1. Longitudinal ultra-soft volumetric beam fade (v=1 near lens -> soft glow, v=0 far tip -> 0)
  const buildBeamTex = (): THREE.CanvasTexture => {
    const [c, ctx] = makeOffscreenCanvas(64, 256);
    if (!c || !ctx) return makeDummyTex();
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.035)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    g.addColorStop(0.76, 'rgba(255,255,255,0.34)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.98, 'rgba(255,255,255,0.72)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.userData = { shared: true };
    return t;
  };

  // 2. Smooth Gaussian-like lens bloom halo (soft diffused aureole, zero harsh pinpoint glare)
  const buildHaloTex = (): THREE.CanvasTexture => {
    const S = 128;
    const [c, ctx] = makeOffscreenCanvas(S, S);
    if (!c || !ctx) return makeDummyTex();
    const g = ctx.createRadialGradient(S / 2, S / 2, 1, S / 2, S / 2, S / 2);
    g.addColorStop(0.0, 'rgba(255,255,255,0.86)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.66, 'rgba(255,255,255,0.07)');
    g.addColorStop(0.88, 'rgba(255,255,255,0.015)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    // Very faint broad atmospheric horizontal scatter
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.scale(1.0, 0.36);
    const fg = ctx.createRadialGradient(0, 0, 2, 0, 0, S * 0.48);
    fg.addColorStop(0.0, 'rgba(255,255,255,0.18)');
    fg.addColorStop(0.5, 'rgba(255,255,255,0.06)');
    fg.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(0, 0, S * 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const t = new THREE.CanvasTexture(c);
    t.userData = { shared: true };
    return t;
  };

  // 3. Broad, softly diffused projected headlight ground pool (no sharp oval cutoff)
  const buildFrontPoolTex = (): THREE.CanvasTexture => {
    const [c, ctx] = makeOffscreenCanvas(256, 256);
    if (!c || !ctx) return makeDummyTex();
    ctx.save();
    ctx.translate(128, 134);
    ctx.scale(0.96, 1.0);
    const g1 = ctx.createRadialGradient(0, 14, 12, 0, -6, 128);
    g1.addColorStop(0.0, 'rgba(255,255,255,0.48)');
    g1.addColorStop(0.28, 'rgba(255,255,255,0.34)');
    g1.addColorStop(0.58, 'rgba(255,255,255,0.15)');
    g1.addColorStop(0.84, 'rgba(255,255,255,0.035)');
    g1.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g1;
    ctx.fillRect(-150, -150, 300, 300);
    ctx.restore();
    // Subtle wide right-side curb wash (RHT)
    ctx.save();
    ctx.translate(148, 96);
    ctx.scale(0.7, 0.92);
    const g2 = ctx.createRadialGradient(0, 0, 6, 0, 0, 108);
    g2.addColorStop(0.0, 'rgba(255,255,255,0.18)');
    g2.addColorStop(0.55, 'rgba(255,255,255,0.06)');
    g2.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g2;
    ctx.fillRect(-120, -120, 240, 240);
    ctx.restore();
    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createLinearGradient(0, 0, 0, 256);
    mask.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    mask.addColorStop(0.24, 'rgba(255,255,255,1.0)');
    mask.addColorStop(0.82, 'rgba(255,255,255,1.0)');
    mask.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.userData = { shared: true };
    return t;
  };

  // 4. Soft round rear brake/tail ground spill
  const buildSoftOvalTex = (innerAlpha: number): THREE.CanvasTexture => {
    const S = 128;
    const [c, ctx] = makeOffscreenCanvas(S, S);
    if (!c || !ctx) return makeDummyTex();
    const g = ctx.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
    g.addColorStop(0.0, `rgba(255,255,255,${innerAlpha})`);
    g.addColorStop(0.45, `rgba(255,255,255,${innerAlpha * 0.36})`);
    g.addColorStop(0.82, `rgba(255,255,255,${innerAlpha * 0.06})`);
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const t = new THREE.CanvasTexture(c);
    t.userData = { shared: true };
    return t;
  };

  _sharedTex = {
    beamAlpha: buildBeamTex(),
    halo: buildHaloTex(),
    frontPool: buildFrontPoolTex(),
    rearPool: buildSoftOvalTex(0.46),
    salonPool: buildSoftOvalTex(0.38),
  };
  return _sharedTex;
}

/**
 * Fresnel-feathered volumetric light shaft material: silhouette edges smoothly melt
 * to zero from every viewing angle (zero harsh cone lines!).
 */
export function createDiffusedBeamMaterial(
  color: string,
  fresnelPow = 1.95
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 0.0 },
      uFresnelPow: { value: fresnelPow },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFresnelPow;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float v = clamp(vUv.y, 0.0, 1.0);
        float nearFade = smoothstep(1.0, 0.91, v);
        float farFade = pow(v, 2.35);
        vec3 N = normalize(vNormalV);
        vec3 V = normalize(vViewPos);
        float ndotv = abs(dot(N, V));
        float edgeFade = pow(clamp(ndotv, 0.0, 1.0), uFresnelPow);
        float a = uOpacity * nearFade * farFade * edgeFade;
        if (a < 0.001) discard;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Build an open-ended tapered volumetric shaft extending from z=0 (lens) to z=-len */
function createBeamShaftGeo(rNear: number, rFar: number, len: number): THREE.BufferGeometry {
  // CylinderGeometry: y=+len/2 -> top (v=1), y=-len/2 -> bottom (v=0)
  // After rotateX(-PI/2): top (+y) goes to z=0? Wait: (0, y, 0) rotated -PI/2 around X -> (0, 0, -y).
  // So +len/2 (v=1, rTop) goes to z=-len/2, -len/2 (v=0, rBot) goes to z=+len/2.
  // Use rotateX(+PI/2): +y -> +z (near lens), -y -> -z (far tip).
  const g = new THREE.CylinderGeometry(rNear, rFar, len, 18, 1, true);
  g.rotateX(Math.PI * 0.5);
  g.translate(0, 0, -len * 0.5);
  return g;
}

export function createTramLightRig(config: TramLightConfig): TramLightRig {
  const stex = getSharedLightTextures();
  const root = new THREE.Group();
  root.name = 'tram_light_rig';
  root.userData.noMerge = true;

  const mats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const innerBeams: THREE.Mesh[] = [];
  const outerBeams: THREE.Mesh[] = [];
  const headHalos: THREE.Sprite[] = [];
  const tailHalos: THREE.Sprite[] = [];
  const salonPools: THREE.Mesh[] = [];
  let mainSpot: THREE.SpotLight | undefined;
  let mainTarget: THREE.Object3D | undefined;
  let fillSpot: THREE.SpotLight | undefined;
  let fillTarget: THREE.Object3D | undefined;
  let salonLight: THREE.PointLight | undefined;
  let frontPool: THREE.Mesh | undefined;
  let rearPool: THREE.Mesh | undefined;

  const markNoMerge = (o: THREE.Object3D) => {
    o.userData.noMerge = true;
    o.userData.isLightEffect = true;
  };

  if (config.hasFrontCab && config.headLampXs.length > 0) {
    // Lens bloom halo sprites (rendered on BOTH player and AI trams — 1 quad per lamp!)
    for (const lx of config.headLampXs) {
      const hMat = new THREE.SpriteMaterial({
        map: stex.halo,
        color: config.haloColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      mats.push(hMat);
      const sp = new THREE.Sprite(hMat);
      sp.position.set(lx, config.headLampY, config.headLampZ - 0.09);
      const baseSz = config.headLampXs.length === 1 ? 0.95 : config.isLed ? 0.78 : 0.72;
      sp.scale.set(baseSz * 1.18, baseSz, 1);
      markNoMerge(sp);
      root.add(sp);
      headHalos.push(sp);
    }

    // Broad, softly diffused projected headlight ground pool (slightly above rails at y=0.065)
    const fpGeo = new THREE.PlaneGeometry(config.isPlayer ? 12.6 : 7.6, config.isPlayer ? 26 : 15);
    fpGeo.rotateX(-Math.PI * 0.5);
    fpGeo.translate(0, 0, config.isPlayer ? -13.2 : -7.6);
    geos.push(fpGeo);
    const fpMat = new THREE.MeshBasicMaterial({
      map: stex.frontPool,
      color: config.beamColor,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    mats.push(fpMat);
    frontPool = new THREE.Mesh(fpGeo, fpMat);
    frontPool.position.set(0, 0.065, config.headLampZ + 0.1);
    frontPool.renderOrder = 3;
    markNoMerge(frontPool);
    root.add(frontPool);

    if (config.isPlayer) {
      // Dual-layer Fresnel-feathered volumetric haze shafts per headlamp (broad & silky, zero hard edges!)
      const isSingle = config.headLampXs.length === 1;
      const inGeo = createBeamShaftGeo(isSingle ? 0.24 : 0.19, isSingle ? 2.85 : 2.35, 19.0);
      const outGeo = createBeamShaftGeo(isSingle ? 0.36 : 0.3, isSingle ? 5.2 : 4.5, 16.0);
      geos.push(inGeo, outGeo);

      for (const lx of config.headLampXs) {
        const inMat = createDiffusedBeamMaterial(config.beamColor, 2.05);
        const outMat = createDiffusedBeamMaterial(config.beamColor, 1.55);
        mats.push(inMat, outMat);

        const inMesh = new THREE.Mesh(inGeo, inMat);
        inMesh.position.set(lx, config.headLampY, config.headLampZ - 0.02);
        inMesh.rotation.x = -0.05;
        inMesh.rotation.y = lx * -0.014;
        inMesh.renderOrder = 4;
        markNoMerge(inMesh);
        root.add(inMesh);
        innerBeams.push(inMesh);

        const outMesh = new THREE.Mesh(outGeo, outMat);
        outMesh.position.set(lx, config.headLampY, config.headLampZ - 0.01);
        outMesh.rotation.x = -0.065;
        outMesh.renderOrder = 4;
        markNoMerge(outMesh);
        root.add(outMesh);
        outerBeams.push(outMesh);
      }

      // Primary wide-throw curve-aimed SpotLight (maximum penumbra=1.0 for velvety diffused falloff!)
      mainSpot = new THREE.SpotLight(
        config.beamColor,
        0,
        config.isLed ? 96 : 78,
        Math.PI * 0.34,
        1.0,
        0.92
      );
      mainSpot.position.set(0, config.headLampY + 0.34, config.headLampZ - 0.14);
      mainTarget = new THREE.Object3D();
      mainTarget.position.set(0, -1.5, config.headLampZ - 28);
      root.add(mainTarget);
      mainSpot.target = mainTarget;
      root.add(mainSpot);

      // Broad near-field rail/switch/curb wash SpotLight (smooth penumbra=1.0)
      fillSpot = new THREE.SpotLight(
        config.beamColor,
        0,
        38,
        Math.PI * 0.48,
        1.0,
        1.02
      );
      fillSpot.position.set(0, config.headLampY + 0.65, config.headLampZ + 0.25);
      fillTarget = new THREE.Object3D();
      fillTarget.position.set(0, -1.7, config.headLampZ - 11.0);
      root.add(fillTarget);
      fillSpot.target = fillTarget;
      root.add(fillSpot);
    }
  }

  // Rear taillight halos & crimson brake spill pool
  if (config.hasRearEnd && config.tailLampXs.length > 0) {
    for (const tx of config.tailLampXs) {
      const tMat = new THREE.SpriteMaterial({
        map: stex.halo,
        color: '#ff2b22',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      mats.push(tMat);
      const sp = new THREE.Sprite(tMat);
      sp.position.set(tx, config.tailLampY, config.tailLampZ + 0.08);
      sp.scale.set(0.55, 0.48, 1);
      markNoMerge(sp);
      root.add(sp);
      tailHalos.push(sp);
    }
    if (config.isPlayer) {
      const rpGeo = new THREE.PlaneGeometry(3.8, 5.2);
      rpGeo.rotateX(-Math.PI * 0.5);
      rpGeo.translate(0, 0, 2.7);
      geos.push(rpGeo);
      const rpMat = new THREE.MeshBasicMaterial({
        map: stex.rearPool,
        color: '#ff2e22',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      mats.push(rpMat);
      rearPool = new THREE.Mesh(rpGeo, rpMat);
      rearPool.position.set(0, 0.06, config.tailLampZ - 0.05);
      rearPool.renderOrder = 3;
      markNoMerge(rearPool);
      root.add(rearPool);
    }
  }

  // Warm interior salon light spill on player tram (broad soft side wash + gentle PointLight)
  if (config.isPlayer && config.carLength > 5) {
    const spGeo = new THREE.PlaneGeometry(4.4, config.carLength * 0.98);
    spGeo.rotateX(-Math.PI * 0.5);
    geos.push(spGeo);
    for (const sx of [-1, 1]) {
      const spMat = new THREE.MeshBasicMaterial({
        map: stex.salonPool,
        color: config.salonSpillColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      mats.push(spMat);
      const m = new THREE.Mesh(spGeo, spMat);
      m.position.set(sx * (config.carHalfWidth + 1.45), 0.055, 0);
      m.renderOrder = 2;
      markNoMerge(m);
      root.add(m);
      salonPools.push(m);
    }
    if (config.hasFrontCab) {
      salonLight = new THREE.PointLight(config.salonSpillColor, 0, 19.0, 1.15);
      salonLight.position.set(0.35, 2.05, 0.4);
      root.add(salonLight);
    }
  }

  return {
    root,
    config,
    mainSpot,
    mainTarget,
    fillSpot,
    fillTarget,
    salonLight,
    innerBeams,
    outerBeams,
    frontPool,
    rearPool,
    salonPools,
    headHalos,
    tailHalos,
    mats,
    geos,
    smoothAimX: 0,
    dispose: () => {
      for (const m of mats) m.dispose();
      for (const g of geos) g.dispose();
    },
  };
}

export function updateTramLightRig(
  rig: TramLightRig,
  mode: HeadlightMode,
  darkness: number,
  braking: boolean,
  doorOpenFrac: number,
  curveAimX: number,
  wetness: number,
  dt: number,
  salonManualLevel?: number,
  salonWarm = true
): void {
  const { config } = rig;
  const isOn = mode > 0;
  const isHigh = mode === 2;
  const ledBoost = config.isLed ? 1.24 : 1.0;
  const haze = THREE.MathUtils.clamp(0.14 + darkness * 0.78 + wetness * 0.36, 0.12, 1.15);

  // Smooth lateral steering of main beam into upcoming track curves
  rig.smoothAimX = THREE.MathUtils.lerp(
    rig.smoothAimX,
    THREE.MathUtils.clamp(curveAimX, -9.5, 9.5),
    Math.min(1, dt * 4.5)
  );

  // Headlamp lens bloom halos (broad soft diffused glow, LED keeps gentle DRL when off)
  for (const sp of rig.headHalos) {
    const mat = sp.material as THREE.SpriteMaterial;
    const baseSz = config.headLampXs.length === 1 ? 1.18 : config.isLed ? 0.98 : 0.9;
    if (!isOn) {
      const drl = config.isLed ? 0.16 + darkness * 0.18 : 0;
      mat.opacity = drl;
      sp.visible = drl > 0.01;
      sp.scale.set(baseSz * 0.88, baseSz * 0.72, 1);
    } else {
      const mult = isHigh ? 1.32 : 1.0;
      mat.opacity = THREE.MathUtils.clamp((0.2 + darkness * 0.42 + wetness * 0.1) * mult, 0, 0.78);
      sp.visible = true;
      const sc = baseSz * (isHigh ? 1.35 : 1.0) * (0.95 + darkness * 0.25);
      sp.scale.set(sc * 1.16, sc, 1);
    }
  }

  // Broad, softly diffused projected ground pool decal
  if (rig.frontPool) {
    const mat = rig.frontPool.material as THREE.MeshBasicMaterial;
    if (!isOn) {
      rig.frontPool.visible = false;
      mat.opacity = 0;
    } else {
      rig.frontPool.visible = true;
      const vis = config.isPlayer
        ? (0.032 + darkness * 0.28 + wetness * 0.09) * (isHigh ? 1.28 : 1.0) * ledBoost
        : (0.02 + darkness * 0.16 + wetness * 0.06);
      mat.opacity = THREE.MathUtils.clamp(vis, 0, 0.46);
      if (config.isPlayer) {
        rig.frontPool.scale.set(isHigh ? 1.28 : 1.05, 1, isHigh ? 1.55 : 1.0);
        rig.frontPool.rotation.y = -rig.smoothAimX * 0.018;
      }
    }
  }

  // Dual-layer Fresnel-feathered volumetric beam haze (player only — silky & diffused!)
  const beamPitch = isHigh ? -0.014 : -0.06;
  const beamLenScale = isHigh ? 1.62 : 1.0;
  const beamRadScale = isHigh ? 1.24 : 1.06;
  const yawAim = -rig.smoothAimX * 0.018;
  for (let i = 0; i < rig.innerBeams.length; i++) {
    const im = rig.innerBeams[i];
    const om = rig.outerBeams[i];
    im.visible = isOn;
    om.visible = isOn;
    if (!isOn) continue;
    const lx = config.headLampXs[i] ?? 0;
    const inOp = THREE.MathUtils.clamp((isHigh ? 0.115 : 0.072) * haze * ledBoost, 0, 0.19);
    const outOp = THREE.MathUtils.clamp((isHigh ? 0.072 : 0.046) * haze * ledBoost, 0, 0.12);
    const imMat = im.material as THREE.ShaderMaterial;
    const omMat = om.material as THREE.ShaderMaterial;
    if (imMat.uniforms?.uOpacity) imMat.uniforms.uOpacity.value = inOp;
    if (omMat.uniforms?.uOpacity) omMat.uniforms.uOpacity.value = outOp;
    im.scale.set(beamRadScale, beamRadScale, beamLenScale);
    om.scale.set(beamRadScale * 1.12, beamRadScale * 1.12, beamLenScale * 1.06);
    im.rotation.x = beamPitch;
    om.rotation.x = beamPitch - 0.014;
    im.rotation.y = yawAim + lx * -0.014;
    om.rotation.y = yawAim;
  }

  // Real physical SpotLights (wide, soft penumbra=1.0 wash instead of sharp narrow hotspot)
  if (rig.mainSpot && rig.mainTarget) {
    if (!isOn) {
      rig.mainSpot.intensity = 0;
    } else {
      const base = isHigh ? 30 : 18;
      const darkBoost = isHigh ? 78 : 46;
      rig.mainSpot.intensity = (base + darkness * darkBoost + wetness * 14) * ledBoost;
      rig.mainSpot.distance = (isHigh ? 132 : 84) * (config.isLed ? 1.1 : 1.0);
      rig.mainSpot.angle = isHigh ? Math.PI * 0.39 : Math.PI * 0.34;
      rig.mainSpot.penumbra = 1.0;
      rig.mainTarget.position.set(
        rig.smoothAimX,
        isHigh ? 0.2 : -1.65,
        config.headLampZ - (isHigh ? 46 : 27)
      );
    }
  }
  if (rig.fillSpot) {
    rig.fillSpot.penumbra = 1.0;
    rig.fillSpot.intensity = isOn
      ? (15 + darkness * 38 + wetness * 12) * (isHigh ? 1.22 : 1.0) * ledBoost
      : 0;
  }

  // Rear taillight halos & crimson brake spill
  const tailBase = braking ? 0.92 : isOn ? 0.36 + darkness * 0.36 : 0.12 + darkness * 0.16;
  const tailSz = braking ? 0.78 : isOn ? 0.54 : 0.36;
  for (const sp of rig.tailHalos) {
    const mat = sp.material as THREE.SpriteMaterial;
    mat.opacity = THREE.MathUtils.clamp(tailBase, 0, 0.96);
    sp.visible = mat.opacity > 0.02;
    sp.scale.set(tailSz * 1.25, tailSz, 1);
  }
  if (rig.rearPool) {
    const mat = rig.rearPool.material as THREE.MeshBasicMaterial;
    const ro = (braking ? 0.28 + darkness * 0.42 : isOn ? 0.05 + darkness * 0.18 : 0) * (1 + wetness * 0.25);
    mat.opacity = THREE.MathUtils.clamp(ro, 0, 0.62);
    rig.rearPool.visible = ro > 0.015;
    rig.rearPool.scale.set(braking ? 1.25 : 1.0, 1, braking ? 1.45 : 1.0);
  }

  // Interior salon spill on ground & local PointLight (respects player salon lighting slider/toggle!)
  const salonEff =
    salonManualLevel !== undefined
      ? THREE.MathUtils.clamp(salonManualLevel, 0, 1)
      : undefined;
  const spillHex = salonWarm ? 0xffd48a : 0xdbeaff;
  const salonStrength =
    salonEff !== undefined
      ? THREE.MathUtils.clamp(salonEff * (0.22 + darkness * 0.56 + doorOpenFrac * 0.22), 0, 0.78)
      : THREE.MathUtils.clamp(
          (isOn ? 0.14 : 0.04) + darkness * (isOn ? 0.52 : 0.26) + doorOpenFrac * 0.22,
          0,
          0.72
        );
  for (let i = 0; i < rig.salonPools.length; i++) {
    const m = rig.salonPools[i];
    const isDoorSide = i === 1;
    const op = salonStrength * (isDoorSide ? 0.78 + doorOpenFrac * 0.65 : 0.58);
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.setHex(spillHex);
    mat.opacity = THREE.MathUtils.clamp(op, 0, 0.58);
    m.visible = op > 0.015;
  }
  if (rig.salonLight) {
    rig.salonLight.color.setHex(spillHex);
    rig.salonLight.intensity =
      salonEff !== undefined
        ? salonEff * (3.5 + darkness * 18 + doorOpenFrac * 8.5)
        : isOn || darkness > 0.15
          ? darkness * 16 + doorOpenFrac * 7.5 + (isOn ? 2.5 : 0)
          : 0;
  }
}
