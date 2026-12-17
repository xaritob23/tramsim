import * as THREE from 'three';

interface Spark {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  isElectric: boolean;
}

export class SparkSystem {
  private readonly maxSparks = 220;
  private sparks: Spark[] = [];
  private positions: Float32Array;
  private colors: Float32Array;
  private geo: THREE.BufferGeometry;
  public points: THREE.Points;
  public flashLight: THREE.PointLight;
  private flashLife = 0;

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(this.maxSparks * 3);
    this.colors = new Float32Array(this.maxSparks * 3);

    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(0, -999, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        isElectric: true,
      });
      this.positions[i * 3 + 1] = -999;
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);

    this.flashLight = new THREE.PointLight('#8fdcff', 0, 14, 1.8);
    scene.add(this.flashLight);
  }

  public burst(origin: THREE.Vector3, isElectric: boolean, count = 18): void {
    let spawned = 0;
    for (let i = 0; i < this.maxSparks && spawned < count; i++) {
      const s = this.sparks[i];
      if (!s.active) {
        s.active = true;
        s.pos.copy(origin);
        const speed = (isElectric ? 2.8 : 4.2) * (0.4 + Math.random() * 0.9);
        const theta = Math.random() * Math.PI * 2;
        const phi = isElectric ? Math.random() * Math.PI : Math.random() * Math.PI * 0.45;
        s.vel.set(
          Math.cos(theta) * Math.sin(phi) * speed,
          (isElectric ? Math.cos(phi) * 0.65 : Math.abs(Math.cos(phi)) * 0.75) * speed,
          Math.sin(theta) * Math.sin(phi) * speed
        );
        s.maxLife = 0.22 + Math.random() * 0.36;
        s.life = s.maxLife;
        s.isElectric = isElectric;
        spawned++;
      }
    }
    this.flashLight.position.copy(origin);
    this.flashLight.color.set(isElectric ? '#8ce0ff' : '#ffaa44');
    this.flashLight.intensity = isElectric ? 14 : 6;
    this.flashLife = 0.085;
  }

  public update(dt: number): void {
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      this.flashLight.intensity *= Math.exp(-dt * 28);
      if (this.flashLife <= 0) this.flashLight.intensity = 0;
    }

    let dirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      dirty = true;
      s.life -= dt;
      const i3 = i * 3;
      if (s.life <= 0) {
        s.active = false;
        this.positions[i3 + 1] = -999;
        continue;
      }
      s.vel.y -= 11.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      this.positions[i3] = s.pos.x;
      this.positions[i3 + 1] = s.pos.y;
      this.positions[i3 + 2] = s.pos.z;

      const t = s.life / s.maxLife;
      if (s.isElectric) {
        this.colors[i3] = 0.65 * t;
        this.colors[i3 + 1] = 0.92 * t;
        this.colors[i3 + 2] = 1.0 * t;
      } else {
        this.colors[i3] = 1.0 * t;
        this.colors[i3 + 1] = 0.62 * t;
        this.colors[i3 + 2] = 0.18 * t;
      }
    }
    if (dirty) {
      (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}
