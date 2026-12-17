export interface PlugSlidePose {
  /** Outward translation in meters along +X (0 = flush in body seal) */
  outX: number;
  /** Sliding translation offset in meters along Z (0 = closed centerline) */
  slideZ: number;
  /** Subtle yaw wobble around Y (radians) */
  yaw: number;
  /** Subtle roll tilt around Z (radians) during unlatch / gasket compress */
  roll: number;
  /** Crank-arm swing angle around vertical actuator shaft (radians) */
  armAngle: number;
  /** 0..1 glow intensity for illuminated doorway step-well */
  stepGlow: number;
}

export interface FoldDoorPose {
  /** Hinge rotation around Y in radians (0 = closed flat) */
  angleY: number;
  /** Tiny vertical drop/lift in meters from cam-hinge */
  dropY: number;
  /** Subtle outward rattle on latch */
  outX: number;
  /** 0..1 glow intensity for doorway step-well */
  stepGlow: number;
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutQuart = (t: number): number => {
  const c = clamp01(t);
  return c < 0.5 ? 8 * c * c * c * c : 1 - Math.pow(-2 * c + 2, 4) / 2;
};

/**
 * Multi-stage asymmetric kinematics for modern/classic plug-slide (прислонно-сдвижные) tram doors:
 * - Opening: pneumatic unlatch kick -> circular-arc parallelogram crank pop-out ->
 *            asymmetric linear rail glide -> damped rubber-buffer end-stop settle.
 * - Closing: crisp breakaway -> steady glide -> soft-close pinch-guard deceleration ->
 *            flush crank pull-in -> over-center pneumatic gasket compression snap.
 */
export function evalPlugSlideDoor(
  rawProgress: number,
  closing: boolean,
  leafSide: -1 | 1,
  plugOutMax: number,
  slideMaxZ: number,
  stagger = 0
): PlugSlidePose {
  // Asymmetric slight lead/lag between paired leaves (leading leaf clears seal fractionally earlier)
  const effStagger = closing ? stagger * 0.72 : stagger;
  const p = clamp01((rawProgress - effStagger) / Math.max(0.12, 1 - Math.abs(effStagger)));
  const maxCrank = 1.18; // ~68° crank rotation

  if (!closing) {
    // 1. Pneumatic unlatch impulse (0.00 -> 0.09)
    const unlatchT = clamp01(p / 0.09);
    const unlatchPulse = Math.sin(unlatchT * Math.PI);

    // 2. Circular-arc parallelogram crank swing outward (0.04 -> 0.31)
    const swingT = easeInOutQuart((p - 0.04) / 0.27);
    const crankTheta = swingT * maxCrank;
    let outX = (plugOutMax * Math.sin(crankTheta)) / Math.sin(maxCrank);
    // Subtle arc arc-lead in Z as the crank pivots outward
    const arcLeadZ = leafSide * Math.min(0.06, slideMaxZ * 0.09) * (1 - Math.cos(crankTheta));

    // 3. Smooth linear glide along upper & lower guide rail (0.24 -> 0.91)
    const glideRaw = clamp01((p - 0.24) / 0.67);
    // Quick crisp pneumatic launch, gentle cushioned deceleration into stop
    const glideEased = 0.68 * easeOutCubic(glideRaw) + 0.32 * smoothstep(glideRaw);
    const mainSlide = leafSide * (slideMaxZ - Math.abs(arcLeadZ)) * glideEased;

    // 4. Damped rubber-buffer end-stop settle (0.87 -> 1.00)
    const bounceT = clamp01((p - 0.87) / 0.13);
    const endBounce =
      bounceT > 0 && bounceT < 1
        ? -leafSide * Math.sin(bounceT * Math.PI * 2.25) * Math.exp(-bounceT * 4.4) * 0.014
        : 0;

    // Tiny micro-kick on outward swing stop
    const swingStopT = clamp01((p - 0.28) / 0.12);
    const swingJitter =
      swingStopT > 0 && swingStopT < 1
        ? Math.sin(swingStopT * Math.PI * 1.8) * Math.exp(-swingStopT * 4.0) * 0.005
        : 0;
    outX += swingJitter;

    const yaw =
      leafSide * unlatchPulse * 0.022 +
      leafSide * Math.sin(swingT * Math.PI) * 0.016 -
      endBounce * 0.45;
    const roll = -unlatchPulse * 0.012 + Math.sin(swingT * Math.PI) * 0.014 + endBounce * 0.55;

    return {
      outX: Math.max(0, outX),
      slideZ: arcLeadZ + mainSlide + endBounce,
      yaw,
      roll,
      armAngle: leafSide * crankTheta,
      stepGlow: smoothstep((p - 0.05) / 0.22),
    };
  }

  // === CLOSING (p moves 1 -> 0) ===
  // 1. Glide back from open (1.0 -> 0.28), pausing subtly in a soft-close pinch-guard taper near 0.38..0.28
  const glideRaw = clamp01((p - 0.27) / 0.73);
  const softCurve =
    glideRaw < 0.22
      ? Math.pow(glideRaw / 0.22, 1.55) * 0.18 // gentle pinch-guard kiss
      : 0.18 + 0.82 * smoothstep((glideRaw - 0.22) / 0.78);

  // 2. Breakaway micro-jolt leaving the open buffer (0.92 -> 1.0)
  const breakT = clamp01((1 - p) / 0.08);
  const breakPulse = breakT > 0 && breakT < 1 ? Math.sin(breakT * Math.PI) * 0.006 : 0;

  // 3. Crank pulls leaf smoothly inward flush into seal (0.29 -> 0.045)
  const swingT = easeInOutQuart((p - 0.045) / 0.245);
  const crankTheta = swingT * maxCrank;
  let outX = (plugOutMax * Math.sin(crankTheta)) / Math.sin(maxCrank);
  const arcLeadZ = leafSide * Math.min(0.06, slideMaxZ * 0.09) * (1 - Math.cos(crankTheta));
  const mainSlide = leafSide * (slideMaxZ - Math.abs(arcLeadZ)) * softCurve;

  // 4. Crisp over-center pneumatic latch-in & rubber gasket compression shudder (0.00 -> 0.08)
  const latchT = clamp01(1 - p / 0.08);
  const latchSnap =
    p > 0.0005 && latchT > 0
      ? -Math.sin(latchT * Math.PI * 2.1) * Math.exp(-latchT * 4.8) * 0.0065
      : 0;
  outX = Math.max(-0.003, outX + latchSnap);

  const yaw =
    -leafSide * Math.sin(swingT * Math.PI) * 0.015 +
    leafSide * breakPulse * 0.9 -
    leafSide * latchSnap * 1.1;
  const roll = -Math.sin(swingT * Math.PI) * 0.013 + latchSnap * 1.4;

  return {
    outX,
    slideZ: arcLeadZ + mainSlide - leafSide * breakPulse,
    yaw,
    roll,
    armAngle: leafSide * crankTheta,
    stepGlow: smoothstep((p - 0.04) / 0.22),
  };
}

/**
 * Realistic multi-stage kinematics for vintage hinged / bi-fold doors (АО-88, СВ-04).
 */
export function evalFoldDoor(
  rawProgress: number,
  closing: boolean,
  side: -1 | 1,
  maxAngle = 1.48,
  stagger = 0
): FoldDoorPose {
  const effStagger = closing ? stagger * 0.65 : stagger;
  const p = clamp01((rawProgress - effStagger) / Math.max(0.15, 1 - Math.abs(effStagger)));

  let eased: number;
  let overshoot = 0;
  if (!closing) {
    // Crisp pneumatic pop-open, slows smoothly at 85°, tiny spring rebound
    eased = 0.55 * easeOutCubic(p) + 0.45 * easeInOutQuart(p);
    const bt = clamp01((p - 0.84) / 0.16);
    if (bt > 0 && bt < 1) {
      overshoot = -Math.sin(bt * Math.PI * 2.3) * Math.exp(-bt * 4.2) * 0.045;
    }
  } else {
    // Deliberate weighted swing shut with soft catch and gasket bounce
    eased = p < 0.24 ? Math.pow(p / 0.24, 1.45) * 0.2 : 0.2 + 0.8 * smoothstep((p - 0.24) / 0.76);
    const lt = clamp01(1 - p / 0.09);
    if (p > 0.0005 && lt > 0) {
      overshoot = Math.sin(lt * Math.PI * 2.2) * Math.exp(-lt * 4.6) * 0.028;
    }
  }

  return {
    angleY: side * Math.max(0, eased * maxAngle + overshoot),
    dropY: -Math.sin(eased * Math.PI) * 0.004,
    outX: p > 0.001 && p < 0.08 ? Math.sin((p / 0.08) * Math.PI) * 0.005 : 0,
    stepGlow: smoothstep((p - 0.05) / 0.25),
  };
}
