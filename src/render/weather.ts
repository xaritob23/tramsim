import * as THREE from 'three';
import type { WeatherId } from '../types';

export interface WeatherPreset {
  id: WeatherId;
  label: string;
  shortLabel: string;
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  skyGround: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  sunDir: THREE.Vector3;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  fogDensity: number;
  darkness: number; // 0 = bright day, 1 = dusk/night
  wetness: number; // 0..1 reduces road roughness
  rainOpacity: number;
  exposure: number;
}

export const WEATHER_ORDER: WeatherId[] = ['day', 'monsoon', 'sunset', 'dusk'];

export const WEATHER_PRESETS: Record<WeatherId, WeatherPreset> = {
  day: {
    id: 'day',
    label: 'Душный день',
    shortLabel: 'День',
    skyTop: new THREE.Color('#86999e'),
    skyHorizon: new THREE.Color('#d8d1bc'),
    skyGround: new THREE.Color('#857a65'),
    sunColor: new THREE.Color('#ffe9c6'),
    sunIntensity: 1.48,
    sunDir: new THREE.Vector3(0.62, 0.56, 0.44).normalize(),
    hemiSky: new THREE.Color('#dde2da'),
    hemiGround: new THREE.Color('#84765e'),
    hemiIntensity: 1.52,
    fogColor: new THREE.Color('#d4ccb6'),
    fogDensity: 0.0022,
    darkness: 0.06,
    wetness: 0.18,
    rainOpacity: 0,
    exposure: 1.0,
  },
  monsoon: {
    id: 'monsoon',
    label: 'Муссонный ливень',
    shortLabel: 'Муссон',
    skyTop: new THREE.Color('#4a565a'),
    skyHorizon: new THREE.Color('#87918e'),
    skyGround: new THREE.Color('#484c45'),
    sunColor: new THREE.Color('#c3d0cd'),
    sunIntensity: 0.62,
    sunDir: new THREE.Vector3(0.35, 0.72, 0.3).normalize(),
    hemiSky: new THREE.Color('#a0aca9'),
    hemiGround: new THREE.Color('#4e5148'),
    hemiIntensity: 1.48,
    fogColor: new THREE.Color('#808a86'),
    fogDensity: 0.0044,
    darkness: 0.46,
    wetness: 0.92,
    rainOpacity: 0.48,
    exposure: 0.96,
  },
  sunset: {
    id: 'sunset',
    label: 'Пыльный закат',
    shortLabel: 'Закат',
    skyTop: new THREE.Color('#5a5d70'),
    skyHorizon: new THREE.Color('#d8996b'),
    skyGround: new THREE.Color('#70533f'),
    sunColor: new THREE.Color('#ffbe82'),
    sunIntensity: 1.42,
    sunDir: new THREE.Vector3(-0.78, 0.25, 0.36).normalize(),
    hemiSky: new THREE.Color('#d8aa8e'),
    hemiGround: new THREE.Color('#6a5543'),
    hemiIntensity: 1.28,
    fogColor: new THREE.Color('#cc946c'),
    fogDensity: 0.0033,
    darkness: 0.38,
    wetness: 0.28,
    rainOpacity: 0,
    exposure: 0.98,
  },
  dusk: {
    id: 'dusk',
    label: 'Влажные сумерки',
    shortLabel: 'Сумерки',
    skyTop: new THREE.Color('#222b3a'),
    skyHorizon: new THREE.Color('#56505b'),
    skyGround: new THREE.Color('#282420'),
    sunColor: new THREE.Color('#9aaac7'),
    sunIntensity: 0.36,
    sunDir: new THREE.Vector3(0.4, 0.42, -0.6).normalize(),
    hemiSky: new THREE.Color('#5c6982'),
    hemiGround: new THREE.Color('#38312a'),
    hemiIntensity: 0.92,
    fogColor: new THREE.Color('#424049'),
    fogDensity: 0.0042,
    darkness: 0.92,
    wetness: 0.45,
    rainOpacity: 0,
    exposure: 1.04,
  },
};

export interface WeatherSystem {
  current: WeatherId;
  darkness: number;
  wetness: number;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  skyMesh: THREE.Mesh;
  rainLines: THREE.LineSegments;
  setWeather: (id: WeatherId, instant?: boolean) => void;
  update: (
    dt: number,
    cameraPos: THREE.Vector3,
    focusPos: THREE.Vector3,
    renderer: THREE.WebGLRenderer
  ) => void;
}

export function createWeatherSystem(
  scene: THREE.Scene,
  initial: WeatherId
): WeatherSystem {
  const preset = WEATHER_PRESETS[initial];

  const fog = new THREE.FogExp2(preset.fogColor.clone(), preset.fogDensity);
  scene.fog = fog;
  scene.background = preset.fogColor.clone();

  const hemi = new THREE.HemisphereLight(
    preset.hemiSky.clone(),
    preset.hemiGround.clone(),
    preset.hemiIntensity
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(preset.sunColor.clone(), preset.sunIntensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 210;
  const d = 58;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 4.5;
  scene.add(sun);
  scene.add(sun.target);

  // Subtle shadowless counter-fill sky bounce for soft diffused ambient shading
  const bounceFill = new THREE.DirectionalLight(preset.hemiSky.clone(), preset.hemiIntensity * 0.26);
  bounceFill.position.copy(preset.sunDir).multiplyScalar(-1);
  bounceFill.position.y = Math.max(0.45, bounceFill.position.y + 0.85);
  scene.add(bounceFill);

  // Hazy atmospheric Karnapur gradient sky dome with soft glowing sun disc
  const skyUniforms = {
    uTop: { value: preset.skyTop.clone() },
    uHorizon: { value: preset.skyHorizon.clone() },
    uGround: { value: preset.skyGround.clone() },
    uSunDir: { value: preset.sunDir.clone() },
    uSunColor: { value: preset.sunColor.clone() },
  };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 col = h >= 0.0
          ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.58))
          : mix(uHorizon, uGround, clamp(-h * 3.5, 0.0, 1.0));
        float sunAmt = max(dot(normalize(vDir), normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sunAmt, 5.0) * 0.28;
        col += uSunColor * pow(sunAmt, 42.0) * 0.28;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(3200, 24, 16), skyMat);
  scene.add(skyMesh);

  // Lightweight animated monsoon rain streak field centered around camera
  const dropCount = 1400;
  const positions = new Float32Array(dropCount * 6);
  const boxX = 46;
  const boxY = 26;
  const boxZ = 46;
  for (let i = 0; i < dropCount; i++) {
    const x = (Math.random() - 0.5) * boxX;
    const y = Math.random() * boxY;
    const z = (Math.random() - 0.5) * boxZ;
    const i6 = i * 6;
    positions[i6] = x;
    positions[i6 + 1] = y;
    positions[i6 + 2] = z;
    positions[i6 + 3] = x - 0.14;
    positions[i6 + 4] = y - 1.05;
    positions[i6 + 5] = z + 0.08;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: '#c8d6d4',
    transparent: true,
    opacity: preset.rainOpacity,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = preset.rainOpacity > 0.01;
  scene.add(rainLines);

  const curDir = preset.sunDir.clone();

  const sys: WeatherSystem = {
    current: initial,
    darkness: preset.darkness,
    wetness: preset.wetness,
    sun,
    hemi,
    fog,
    skyMesh,
    rainLines,
    setWeather(id: WeatherId, instant = false) {
      sys.current = id;
      if (instant) {
        const p = WEATHER_PRESETS[id];
        skyUniforms.uTop.value.copy(p.skyTop);
        skyUniforms.uHorizon.value.copy(p.skyHorizon);
        skyUniforms.uGround.value.copy(p.skyGround);
        skyUniforms.uSunColor.value.copy(p.sunColor);
        curDir.copy(p.sunDir);
        skyUniforms.uSunDir.value.copy(p.sunDir);
        sun.color.copy(p.sunColor);
        sun.intensity = p.sunIntensity;
        hemi.color.copy(p.hemiSky);
        hemi.groundColor.copy(p.hemiGround);
        hemi.intensity = p.hemiIntensity;
        bounceFill.color.copy(p.hemiSky);
        bounceFill.intensity = p.hemiIntensity * 0.26;
        bounceFill.position.copy(p.sunDir).multiplyScalar(-1);
        bounceFill.position.y = Math.max(0.45, bounceFill.position.y + 0.85);
        fog.color.copy(p.fogColor);
        fog.density = p.fogDensity;
        (scene.background as THREE.Color).copy(p.fogColor);
        sys.darkness = p.darkness;
        sys.wetness = p.wetness;
        rainMat.opacity = p.rainOpacity;
        rainLines.visible = p.rainOpacity > 0.01;
      }
    },
    update(dt, cameraPos, focusPos, renderer) {
      const p = WEATHER_PRESETS[sys.current];
      const k = Math.min(1, dt * 1.8);

      skyUniforms.uTop.value.lerp(p.skyTop, k);
      skyUniforms.uHorizon.value.lerp(p.skyHorizon, k);
      skyUniforms.uGround.value.lerp(p.skyGround, k);
      skyUniforms.uSunColor.value.lerp(p.sunColor, k);
      curDir.lerp(p.sunDir, k).normalize();
      skyUniforms.uSunDir.value.copy(curDir);

      sun.color.lerp(p.sunColor, k);
      sun.intensity = THREE.MathUtils.lerp(sun.intensity, p.sunIntensity, k);
      hemi.color.lerp(p.hemiSky, k);
      hemi.groundColor.lerp(p.hemiGround, k);
      hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, p.hemiIntensity, k);
      bounceFill.color.lerp(p.hemiSky, k);
      bounceFill.intensity = THREE.MathUtils.lerp(bounceFill.intensity, p.hemiIntensity * 0.26, k);

      fog.color.lerp(p.fogColor, k);
      fog.density = THREE.MathUtils.lerp(fog.density, p.fogDensity, k);
      (scene.background as THREE.Color).copy(fog.color);

      sys.darkness = THREE.MathUtils.lerp(sys.darkness, p.darkness, k);
      sys.wetness = THREE.MathUtils.lerp(sys.wetness, p.wetness, k);
      renderer.toneMappingExposure = THREE.MathUtils.lerp(
        renderer.toneMappingExposure,
        p.exposure,
        k
      );

      // Keep shadow frustum anchored tightly on the player's tram
      sun.position.copy(focusPos).addScaledVector(curDir, 85);
      sun.target.position.copy(focusPos);
      sun.target.updateMatrixWorld();

      skyMesh.position.copy(cameraPos);

      // Animate falling rain streaks
      rainMat.opacity = THREE.MathUtils.lerp(rainMat.opacity, p.rainOpacity, k * 1.5);
      rainLines.visible = rainMat.opacity > 0.015;
      if (rainLines.visible) {
        rainLines.position.set(cameraPos.x, cameraPos.y - 6, cameraPos.z);
        const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const fall = 29 * dt;
        const drift = -3.8 * dt;
        for (let i = 0; i < dropCount; i++) {
          const i6 = i * 6;
          let y = arr[i6 + 1] - fall;
          let x = arr[i6] + drift;
          if (y < 0) y += boxY;
          if (x < -boxX * 0.5) x += boxX;
          arr[i6] = x;
          arr[i6 + 1] = y;
          arr[i6 + 3] = x - 0.14;
          arr[i6 + 4] = y - 1.05;
        }
        attr.needsUpdate = true;
      }
    },
  };

  return sys;
}
