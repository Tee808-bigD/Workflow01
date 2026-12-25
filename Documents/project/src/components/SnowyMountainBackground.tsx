import React, { useEffect, useRef } from "react";

type Flake = { x: number; y: number; r: number; vx: number; vy: number; layer: number };
type Puff = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
  tint: string;
};
type Star = { x: number; y: number; r: number; phase: number };
type Pt = { x: number; y: number };

type LayerSpec = {
  baseY: number;
  amp: number;
  seed: number;
  parallax: number;
  fillTop: string;
  fillBottom: string;
  snowLight: string;
  snowMid: string;
  snowShadow: string;
  snowAlpha: number;
  snowLine: number;
  rim: string;
  ridgeStep: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Safe rounded-rect path for browsers without ctx.roundRect (Chrome <99, Safari <16, Firefox <112).
function safeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  if (typeof (ctx as any).roundRect === "function") {
    ctx.beginPath();
    (ctx as any).roundRect(x, y, w, h, radius);
  } else {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}

const MOTION_KEY = "swarm_motion";

// Manual override so users on Battery Saver / reduced-motion can still see the animation.
export function getSwarmMotion(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) === "on";
  } catch {
    return false;
  }
}

export function setSwarmMotion(on: boolean) {
  try {
    if (on) localStorage.setItem(MOTION_KEY, "on");
    else localStorage.removeItem(MOTION_KEY);
  } catch {}
  try {
    window.dispatchEvent(new Event("swarm-motion"));
  } catch {}
}

export const SnowyMountainBackground = React.memo(function SnowyMountainBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let forceMotion = getSwarmMotion();
    let reduced = prefersReduced && !forceMotion;
    console.info("[BG] reducedMotion:", prefersReduced, "roundRect:", typeof (ctx as any).roundRect);
    let w = (canvas.width = Math.max(1, window.innerWidth || 1));
    let h = (canvas.height = Math.max(1, window.innerHeight || 1));
    let raf = 0;
    let t = 0;

    const flakes: Flake[] = Array.from({ length: 150 }, () => {
      const layer = Math.random() < 0.5 ? 1 : Math.random() < 0.8 ? 2 : 3;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        r: layer === 1 ? 1.1 : layer === 2 ? 1.9 : 3,
        vx: (Math.random() - 0.5) * 0.4 * layer,
        vy: (0.4 + Math.random() * 0.8) * layer,
        layer,
      };
    });

    const stars: Star[] = Array.from({ length: 90 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.55,
      r: 0.5 + Math.random() * 1.3,
      phase: Math.random() * Math.PI * 2,
    }));

    const puffs: Puff[] = [];
    let lastDust = -1;
    let lastShotIndex = -1;
    let sceneTime = 0;

    const spawnPuffs = (
      x: number,
      y: number,
      count: number,
      speed: number,
      dirX: number,
      tint = "224, 242, 254"
    ) => {
      for (let i = 0; i < count; i++) {
        puffs.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.5) * speed + dirX * speed * 0.5,
          vy: -Math.random() * speed * 0.8 - 0.3,
          life: 0,
          maxLife: 34 + Math.random() * 30,
          r: 1.2 + Math.random() * 2.4,
          tint,
        });
      }
      if (puffs.length > 260) puffs.splice(0, puffs.length - 260);
    };

    const groundAt = (x: number) => {
      const u = clamp(x / w, 0, 1);
      const p0 = h * 0.905;
      const p1 = h * 0.855;
      const p2 = h * 0.912;
      return (1 - u) * (1 - u) * p0 + 2 * (1 - u) * u * p1 + u * u * p2;
    };

    const charScale = () => clamp(w / 1250, 0.62, 1);

    /* ----------------------------- mountains ----------------------------- */

    const hash = (n: number, seed: number) => {
      const v = Math.sin(n * 127.1 + seed * 37.7) * 43758.5453;
      return v - Math.floor(v);
    };

    const buildRange = (spec: LayerSpec, dx: number): { pts: Pt[]; peaks: number[] } => {
      const pts: Pt[] = [];
      const peaks: number[] = [];
      const spacing = spec.ridgeStep;
      let cur = -360;
      pts.push({ x: cur, y: spec.baseY - spec.amp * (0.08 + 0.1 * hash(0, spec.seed)) });
      let k = 0;
      while (cur < w + 420) {
        k++;
        const peakX = cur + spacing * (0.42 + 0.16 * hash(k, spec.seed + 1));
        const peakH = 0.34 + 0.64 * hash(k + 60, spec.seed + 2);
        // secondary shoulder for a less geometric silhouette
        const shoulderX = peakX - spacing * (0.12 + 0.08 * hash(k + 20, spec.seed + 3));
        const shoulderY = spec.baseY - spec.amp * (peakH * (0.55 + 0.15 * hash(k + 90, spec.seed + 4)));
        pts.push({ x: shoulderX + dx, y: shoulderY });
        pts.push({ x: peakX + dx, y: spec.baseY - spec.amp * peakH });
        peaks.push(pts.length - 1);
        const valleyX = peakX + spacing * (0.42 + 0.16 * hash(k + 130, spec.seed + 5));
        const valleyY = spec.baseY - spec.amp * (0.04 + 0.16 * hash(k + 160, spec.seed + 6));
        pts.push({ x: valleyX + dx, y: valleyY });
        cur = valleyX;
      }
      return { pts, peaks };
    };

    const drawMountainLayer = (spec: LayerSpec, dx: number) => {
      const { pts, peaks } = buildRange(spec, dx);
      const minY = spec.baseY - spec.amp;

      // rock body
      ctx.beginPath();
      ctx.moveTo(pts[0].x, h + 10);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(pts[pts.length - 1].x, h + 10);
      ctx.closePath();
      const body = ctx.createLinearGradient(0, minY, 0, Math.min(h, spec.baseY + spec.amp * 0.6));
      body.addColorStop(0, spec.fillTop);
      body.addColorStop(1, spec.fillBottom);
      ctx.fillStyle = body;
      ctx.fill();

      // snow cap on each peak, with a jagged lowersnow line and shaded lee face
      for (let pi = 0; pi < peaks.length; pi++) {
        const peakIdx = peaks[pi];
        const peak = pts[peakIdx];
        const left = pts[peakIdx - 1];
        const right = pts[peakIdx + 1];
        if (!left || !right) continue;

        const depth = spec.amp * (0.34 + 0.12 * hash(pi + 300, spec.seed));
        const snowY = Math.min(peak.y + depth, left.y - 2, right.y - 2);
        if (snowY - peak.y < 4) continue;

        const tl = (snowY - peak.y) / (left.y - peak.y);
        const trr = (snowY - peak.y) / (right.y - peak.y);
        const lx = peak.x + (left.x - peak.x) * tl;
        const rx = peak.x + (right.x - peak.x) * trr;

        // irregular tongues of snow reaching down the gullies
        const bottom: Pt[] = [];
        const span = Math.max(1, rx - lx);
        const count = Math.max(3, Math.floor(span / 13));
        for (let k = 0; k <= count; k++) {
          const bx = lx + (span * k) / count;
          const tooth = 2 + 11 * Math.pow(hash(k + pi * 31, spec.seed + 11), 1.6);
          bottom.push({ x: bx, y: snowY + tooth });
        }

        // cap fill
        ctx.beginPath();
        ctx.moveTo(lx, snowY);
        ctx.lineTo(peak.x, peak.y);
        ctx.lineTo(rx, snowY);
        for (let k = bottom.length - 1; k >= 0; k--) ctx.lineTo(bottom[k].x, bottom[k].y);
        ctx.closePath();
        const snow = ctx.createLinearGradient(0, peak.y, 0, snowY + 14);
        snow.addColorStop(0, spec.snowLight);
        snow.addColorStop(0.55, spec.snowMid);
        snow.addColorStop(1, spec.snowShadow);
        ctx.globalAlpha = spec.snowAlpha;
        ctx.fillStyle = snow;
        ctx.fill();

        // shaded lee side of the snow cap
        ctx.save();
        ctx.clip();
        ctx.beginPath();
        ctx.moveTo(peak.x, peak.y);
        ctx.lineTo(rx + 2, snowY + 2);
        ctx.lineTo(rx + 2, snowY + 20);
        ctx.lineTo(peak.x, snowY + 20);
        ctx.closePath();
        ctx.fillStyle = "rgba(44, 84, 132, 0.4)";
        ctx.fill();
        ctx.restore();
        ctx.globalAlpha = 1;

        // sunlit ridge line on the windward face
        ctx.strokeStyle = spec.rim;
        ctx.lineWidth = 1.3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(lx, snowY);
        ctx.lineTo(peak.x, peak.y);
        ctx.stroke();
      }
    };

    /* ----------------------------- characters ----------------------------- */

    const drawKid = (
      x: number,
      y: number,
      s: number,
      accent: string,
      opts: {
        facing?: number;
        lean?: number;
        legPhase?: number;
        armFront?: number;
        armBack?: number;
        bob?: number;
        duck?: number;
      } = {}
    ) => {
      const f = opts.facing ?? 1;
      ctx.save();
      ctx.translate(x, y + (opts.bob ?? 0) + (opts.duck ?? 0) * s);
      ctx.scale(f * s, s);

      // shadow on the snow
      ctx.fillStyle = "rgba(2, 8, 18, 0.45)";
      ctx.beginPath();
      ctx.ellipse(0, 1, 12, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(opts.lean ?? 0);
      const sw = Math.sin(opts.legPhase ?? 0);

      // legs
      ctx.strokeStyle = "#0a1a2b";
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-1, -10);
      ctx.lineTo(sw * 6.5, -1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(1, -10);
      ctx.lineTo(-sw * 6.5, -1);
      ctx.stroke();

      // back arm
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      const ab = opts.armBack ?? -sw;
      ctx.beginPath();
      ctx.moveTo(-2, -21);
      ctx.lineTo(-2 + Math.cos(ab) * 5 - 3, -21 + Math.sin(ab) * 8 + 6);
      ctx.stroke();

      // parka body
      ctx.fillStyle = "#12324f";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      safeRoundRect(ctx, -7, -26, 14, 17, 5.5);
      ctx.fill();
      ctx.stroke();

      // scarf and fluttering tail
      ctx.fillStyle = accent;
      safeRoundRect(ctx, -6.5, -26.5, 13, 3.4, 1.7);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-6, -24);
      ctx.lineTo(-12 - Math.abs(sw) * 3, -18 + sw * 2.5);
      ctx.lineTo(-7, -20);
      ctx.closePath();
      ctx.fill();

      // hood and face hint
      ctx.fillStyle = "#173c5e";
      ctx.beginPath();
      ctx.arc(1.5, -32, 6.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(236, 248, 255, 0.92)";
      ctx.beginPath();
      ctx.arc(3.8, -31.5, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // front arm and mitten
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.6;
      const af = opts.armFront ?? sw;
      const hx = 3 + Math.cos(af) * 7;
      const hy = -21 + Math.sin(af) * 9 + 5;
      ctx.beginPath();
      ctx.moveTo(3, -21);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(hx, hy, 1.9, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawBigfoot = (x: number, y: number, s: number, phase: number, facing: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(facing * s, s);

      // heavy shadow
      ctx.fillStyle = "rgba(2, 8, 18, 0.5)";
      ctx.beginPath();
      ctx.ellipse(0, 1, 27, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      const sw = Math.sin(phase);
      const bob = -Math.abs(Math.cos(phase)) * 2;

      // legs
      ctx.save();
      ctx.translate(0, bob);
      ctx.strokeStyle = "#16222f";
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-6, -24);
      ctx.lineTo(-6 + sw * 11, -6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(6, -24);
      ctx.lineTo(6 - sw * 11, -6);
      ctx.stroke();

      // wide furry feet
      ctx.fillStyle = "#0f1a26";
      ctx.beginPath();
      ctx.ellipse(-8 + sw * 11, -3, 9.5, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(8 - sw * 11, -3, 9.5, 4, 0, 0, Math.PI * 2);
      ctx.fill();

      // back arm (long, swinging)
      ctx.strokeStyle = "#182838";
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      ctx.moveTo(-9, -52);
      ctx.lineTo(-15 - sw * 6, -37);
      ctx.lineTo(-11 - sw * 13, -26);
      ctx.stroke();

      // hunched furry torso
      const fur = ctx.createLinearGradient(0, -68, 0, -20);
      fur.addColorStop(0, "#243a50");
      fur.addColorStop(1, "#14212f");
      ctx.fillStyle = fur;
      ctx.strokeStyle = "#3d5f80";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, -40, 18, 23, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // fur tufts along the back
      ctx.fillStyle = "#243a50";
      for (let k = 0; k < 7; k++) {
        const a = Math.PI * 0.72 + k * 0.16;
        const fx = Math.cos(a) * 17;
        const fy = -40 + Math.sin(a) * 22;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx - 5 - (k % 2) * 2, fy + 3);
        ctx.lineTo(fx - 1, fy + 6);
        ctx.closePath();
        ctx.fill();
      }

      // belly patch
      ctx.fillStyle = "rgba(58, 82, 104, 0.55)";
      ctx.beginPath();
      ctx.ellipse(4, -36, 9, 14, 0.15, 0, Math.PI * 2);
      ctx.fill();

      // front arm
      ctx.strokeStyle = "#1e3144";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(10, -54);
      ctx.lineTo(16 + sw * 5, -38);
      ctx.lineTo(15 + sw * 14, -27);
      ctx.stroke();
      ctx.fillStyle = "#2a4257";
      ctx.beginPath();
      ctx.arc(15 + sw * 14, -26, 5, 0, Math.PI * 2);
      ctx.fill();

      // head, brow and glowing eyes
      ctx.fillStyle = "#22364a";
      ctx.strokeStyle = "#3d5f80";
      ctx.beginPath();
      ctx.ellipse(8, -64, 11.5, 10, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#132130";
      safeRoundRect(ctx, -2, -69, 19, 4.5, 2);
      ctx.fill();
      ctx.fillStyle = "#ffce6b";
      ctx.shadowColor = "#ffb347";
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.arc(4.5, -64, 1.9, 0, Math.PI * 2);
      ctx.arc(11.5, -64, 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // jaw highlight
      ctx.strokeStyle = "rgba(120, 150, 178, 0.6)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(6, -58);
      ctx.quadraticCurveTo(10, -55.5, 14, -58);
      ctx.stroke();

      ctx.restore();
      ctx.restore();
    };

    /* ----------------------------- activities ----------------------------- */

    const drawSnowmanBuilder = (time: number) => {
      const sc = charScale();
      const bx = Math.max(58 * sc, w * 0.115);
      const snowmanX = bx + 76 * sc;
      const snowmanY = groundAt(snowmanX);
      const cycle = (time * 0.22) % 4;

      const baseR = 17 * sc;
      const midR = 12 * sc;
      const headR = 8.5 * sc;

      // snowman base always present
      ctx.fillStyle = "#e6f2fe";
      ctx.beginPath();
      ctx.ellipse(snowmanX, snowmanY - baseR * 0.65, baseR, baseR * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(70, 110, 155, 0.35)";
      ctx.beginPath();
      ctx.ellipse(snowmanX + baseR * 0.35, snowmanY - baseR * 0.45, baseR * 0.6, baseR * 0.74, 0.2, -0.4, Math.PI * 0.75);
      ctx.fill();

      // middle ball drops in
      if (cycle > 1) {
        const drop = clamp(cycle - 1, 0, 1);
        const my = snowmanY - baseR * 1.45 - midR + (1 - drop) * -34 * sc;
        ctx.fillStyle = "#eaf4ff";
        ctx.beginPath();
        ctx.ellipse(snowmanX, my, midR, midR * 0.95, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // head drops in
      if (cycle > 2) {
        const drop = clamp(cycle - 2, 0, 1);
        const hy = snowmanY - baseR * 1.45 - midR * 1.8 - headR + (1 - drop) * -32 * sc;
        ctx.fillStyle = "#f2f9ff";
        ctx.beginPath();
        ctx.arc(snowmanX, hy, headR, 0, Math.PI * 2);
        ctx.fill();
        // eyes
        ctx.fillStyle = "#0b1f33";
        ctx.beginPath();
        ctx.arc(snowmanX - headR * 0.32, hy - headR * 0.15, headR * 0.14, 0, Math.PI * 2);
        ctx.arc(snowmanX + headR * 0.32, hy - headR * 0.15, headR * 0.14, 0, Math.PI * 2);
        ctx.fill();
        // carrot
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.moveTo(snowmanX, hy + headR * 0.08);
        ctx.lineTo(snowmanX + headR * 0.9, hy + headR * 0.2);
        ctx.lineTo(snowmanX, hy + headR * 0.38);
        ctx.closePath();
        ctx.fill();
      }

      // kid rolling a growing snowball
      const rollX = bx + Math.sin(time * 1.5) * 9 * sc;
      const rollR = (4.5 + ((time * 3) % 5)) * sc;
      const ry = groundAt(rollX + 18 * sc) - rollR * 0.85;
      ctx.fillStyle = "#dbf0ff";
      ctx.beginPath();
      ctx.arc(rollX + 19 * sc, ry, rollR, 0, Math.PI * 2);
      ctx.fill();
      drawKid(rollX, groundAt(rollX), sc, "#22d3ee", {
        legPhase: time * 2.2,
        armFront: 0.75 + Math.sin(time * 4) * 0.35,
        armBack: 0.4,
        bob: Math.abs(Math.sin(time * 2.2)) * 1.5 * sc,
      });

      // helper cheering beside the snowman
      const helperX = snowmanX + 44 * sc;
      drawKid(helperX, groundAt(helperX), sc, "#34d399", {
        facing: -1,
        legPhase: time * 3.2 + 0.6,
        armFront: -1.25 + Math.sin(time * 6) * 0.35,
        armBack: -0.9 - Math.sin(time * 6) * 0.3,
        bob: -Math.abs(Math.sin(time * 4)) * 3 * sc,
      });
    };

    const drawSnowballFight = (time: number) => {
      const sc = charScale();
      const rightX = w * 0.845;
      const leftX = rightX - 142 * sc;
      const leftY = groundAt(leftX);
      const rightY = groundAt(rightX);

      // 0..1 left throws to right, 1..2 right throws to left
      const cycle = (time * 0.42) % 2;
      const toRight = cycle < 1;
      const u = cycle % 1;
      const fly = u > 0.12 && u < 0.78 ? (u - 0.12) / 0.66 : -1;

      const throwerLeft = toRight;
      const throwing = u < 0.2 || u > 0.9;

      // left kid
      drawKid(leftX, leftY, sc, "#22d3ee", {
        facing: 1,
        legPhase: time * 2,
        armFront: throwerLeft && throwing ? -1.45 + Math.sin(time * 14) * 0.25 : 0.35 + Math.sin(time * 3) * 0.2,
        armBack: 0.5,
        duck: !throwerLeft && u > 0.55 ? 4 : 0,
      });
      // right kid
      drawKid(rightX, rightY, sc, "#60a5fa", {
        facing: -1,
        legPhase: time * 2 + 1.4,
        armFront: !throwerLeft && throwing ? -1.45 + Math.sin(time * 14) * 0.25 : 0.35 + Math.sin(time * 3 + 1) * 0.2,
        armBack: 0.5,
        duck: throwerLeft && u > 0.55 ? 4 : 0,
      });

      // snowball in flight
      if (fly >= 0) {
        const fromX = toRight ? leftX + 6 * sc : rightX - 6 * sc;
        const fromY = (toRight ? leftY : rightY) - 34 * sc;
        const toX = toRight ? rightX - 4 * sc : leftX + 4 * sc;
        const toY = (toRight ? rightY : leftY) - 30 * sc;
        const bx = fromX + (toX - fromX) * fly;
        const by = fromY + (toY - fromY) * fly - Math.sin(fly * Math.PI) * 62 * sc;
        ctx.fillStyle = "#f4faff";
        ctx.beginPath();
        ctx.arc(bx, by, 3.4 * sc, 0, Math.PI * 2);
        ctx.fill();
        // small motion trail
        ctx.strokeStyle = "rgba(224, 242, 254, 0.45)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        const tr = 0.06;
        const fu = clamp(fly - tr, 0, 1);
        const tx = fromX + (toX - fromX) * fu;
        const ty = fromY + (toY - fromY) * fu - Math.sin(fu * Math.PI) * 62 * sc;
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }

      // snow puff when a ball lands
      const hitIndex = Math.floor(time * 0.42 * 2);
      if (!reduced && hitIndex !== lastShotIndex) {
        lastShotIndex = hitIndex;
        const landedOnRight = hitIndex % 2 === 0;
        const hx = landedOnRight ? rightX : leftX;
        spawnPuffs(hx, groundAt(hx) - 28 * sc, 5, 1.6, landedOnRight ? 1 : -1);
      }
    };

    const drawChase = (time: number) => {
      const sc = charScale();
      const travel = w + 560 * sc;
      const progress = (time * 84 * clamp(sc, 0.75, 1)) % travel;
      const leadX = w + 170 * sc - progress;

      // three friends running from Bigfoot, right to left
      const runners = [
        { off: 0, accent: "#22d3ee", phase: 0 },
        { off: 58 * sc, accent: "#34d399", phase: 1.7 },
        { off: 110 * sc, accent: "#60a5fa", phase: 3.1 },
      ];
      for (const r of runners) {
        const rx = leadX + r.off;
        const phase = time * 13 + r.phase;
        drawKid(rx, groundAt(rx), sc, r.accent, {
          facing: -1,
          lean: 0.2,
          legPhase: phase,
          armFront: -Math.sin(phase) * 1.1,
          armBack: Math.sin(phase) * 1.1,
          bob: -Math.abs(Math.sin(phase)) * 2.2 * sc,
        });
      }

      // Bigfoot lumbers behind them
      const bfX = leadX + 188 * sc;
      const bfPhase = time * 6.8;
      drawBigfoot(bfX, groundAt(bfX), sc * 1.4, bfPhase, -1);

      // kicked-up snow dust
      if (!reduced && time - lastDust > 0.13) {
        lastDust = time;
        spawnPuffs(bfX + 8 * sc, groundAt(bfX) - 4 * sc, 3, 1.9, 1);
        const tailX = leadX + 58 * sc;
        spawnPuffs(tailX, groundAt(tailX) - 2 * sc, 1, 1.3, 1);
      }
    };

    const drawPuffs = () => {
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.045;
        p.vx *= 0.985;
        p.life++;
        if (p.life >= p.maxLife) {
          puffs.splice(i, 1);
          continue;
        }
        const alpha = 1 - p.life / p.maxLife;
        ctx.fillStyle = `rgba(${p.tint}, ${alpha * 0.8})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.7 + alpha * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const mountainLayers = (): { spec: LayerSpec; dx: number }[] => {
      const px = pointer.current.x;
      const far: LayerSpec = {
        baseY: h * 0.665,
        amp: h * 0.24,
        seed: 1.7,
        parallax: 0,
        fillTop: "#28486a",
        fillBottom: "#0a1829",
        snowLight: "rgba(214, 235, 253, 0.8)",
        snowMid: "rgba(160, 200, 236, 0.74)",
        snowShadow: "rgba(96, 140, 186, 0.64)",
        snowAlpha: 0.9,
        snowLine: 0.34,
        rim: "rgba(214, 238, 255, 0.55)",
        ridgeStep: 230,
      };
      const mid: LayerSpec = {
        baseY: h * 0.778,
        amp: h * 0.185,
        seed: 4.3,
        parallax: 0,
        fillTop: "#1a3450",
        fillBottom: "#071120",
        snowLight: "rgba(232, 245, 255, 0.94)",
        snowMid: "rgba(176, 213, 244, 0.88)",
        snowShadow: "rgba(108, 152, 198, 0.82)",
        snowAlpha: 0.94,
        snowLine: 0.37,
        rim: "rgba(232, 246, 255, 0.72)",
        ridgeStep: 190,
      };
      const near: LayerSpec = {
        baseY: h * 0.874,
        amp: h * 0.13,
        seed: 8.6,
        parallax: 0,
        fillTop: "#122b42",
        fillBottom: "#050e1a",
        snowLight: "rgba(242, 250, 255, 0.97)",
        snowMid: "rgba(190, 222, 248, 0.92)",
        snowShadow: "rgba(120, 162, 206, 0.86)",
        snowAlpha: 0.97,
        snowLine: 0.4,
        rim: "rgba(240, 250, 255, 0.82)",
        ridgeStep: 160,
      };
      return [
        { spec: far, dx: px * 12 },
        { spec: mid, dx: px * -20 + 140 },
        { spec: near, dx: px * 28 + 320 },
      ];
    };

    const render = () => {
      // 1. Deep arctic night sky
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#02050b");
      sky.addColorStop(0.4, "#061324");
      sky.addColorStop(0.75, "#0d2239");
      sky.addColorStop(1, "#16314d");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // 2. Stars
      for (const s of stars) {
        const tw = reduced ? 0.8 : 0.45 + 0.45 * Math.sin(t * 1.4 + s.phase);
        ctx.fillStyle = `rgba(214, 235, 255, ${tw * 0.75})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Cold moon glow
      const moonX = w * 0.82 + pointer.current.x * 6;
      const moonY = h * 0.17 + pointer.current.y * 4;
      const glow = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, 260);
      glow.addColorStop(0, "rgba(135, 214, 255, 0.4)");
      glow.addColorStop(0.3, "rgba(34, 211, 238, 0.13)");
      glow.addColorStop(1, "rgba(3, 6, 12, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      const moon = ctx.createRadialGradient(moonX - 6, moonY - 6, 2, moonX, moonY, 24);
      moon.addColorStop(0, "rgba(246, 252, 255, 0.98)");
      moon.addColorStop(0.7, "rgba(214, 236, 252, 0.95)");
      moon.addColorStop(1, "rgba(176, 208, 234, 0.9)");
      ctx.fillStyle = moon;
      ctx.beginPath();
      ctx.arc(moonX, moonY, 22, 0, Math.PI * 2);
      ctx.fill();
      // soft crater marks
      ctx.fillStyle = "rgba(140, 176, 208, 0.35)";
      ctx.beginPath();
      ctx.arc(moonX - 7, moonY - 5, 4.5, 0, Math.PI * 2);
      ctx.arc(moonX + 6, moonY + 4, 6, 0, Math.PI * 2);
      ctx.arc(moonX - 3, moonY + 9, 3, 0, Math.PI * 2);
      ctx.fill();

      // 4. Snow-capped mountain ranges
      for (const { spec, dx } of mountainLayers()) drawMountainLayer(spec, dx);

      // 5. Snowy foreground bank
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(0, groundAt(0));
      const bankSteps = 48;
      for (let k = 1; k <= bankSteps; k++) {
        const x = (w * k) / bankSteps;
        ctx.lineTo(x, groundAt(x));
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const ground = ctx.createLinearGradient(0, h * 0.85, 0, h);
      ground.addColorStop(0, "#2e5a80");
      ground.addColorStop(0.18, "#22486b");
      ground.addColorStop(1, "#0c1e31");
      ctx.fillStyle = ground;
      ctx.fill();

      // moonlit rim on the snow bank
      ctx.beginPath();
      ctx.moveTo(0, groundAt(0));
      for (let k = 1; k <= bankSteps; k++) {
        const x = (w * k) / bankSteps;
        ctx.lineTo(x, groundAt(x));
      }
      ctx.strokeStyle = "rgba(200, 230, 255, 0.55)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // soft snow drifts
      ctx.fillStyle = "rgba(214, 238, 255, 0.06)";
      for (let k = 0; k < 5; k++) {
        const dx = w * (0.1 + k * 0.2);
        const dy = groundAt(dx) + h * 0.035;
        ctx.beginPath();
        ctx.ellipse(dx, dy, w * 0.11, h * 0.012, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Characters having fun in the snow
      drawSnowmanBuilder(sceneTime);
      drawSnowballFight(sceneTime);
      drawChase(sceneTime);
      drawPuffs();

      // 7. Drifting snowflakes
      for (const f of flakes) {
        if (!reduced) {
          f.x += f.vx + Math.sin((sceneTime + f.y * 0.01) * 1.5) * 0.3;
          f.y += f.vy;
          if (f.y > h) {
            f.y = -4;
            f.x = Math.random() * w;
          }
          if (f.x > w) f.x = 0;
          if (f.x < 0) f.x = w;
        }
        ctx.fillStyle = `rgba(224, 242, 254, ${0.2 + f.layer * 0.18})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = () => {
      raf = 0;
      if (!reduced && !document.hidden) {
        t += 0.016;
        sceneTime += 0.016;
      }
      try {
        render();
      } catch (err) {
        // One drawing error must never kill the animation loop.
        console.error("Background render error:", err);
      }
      if (!reduced) raf = requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (reduced) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        try {
          render();
        } catch (err) {
          console.error("Background render error:", err);
        }
        return;
      }
      if (!raf) raf = requestAnimationFrame(loop);
    };

    const onVisibility = () => {
      if (!document.hidden && !reduced) {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(loop);
      }
    };

    const onMotionChange = () => {
      forceMotion = getSwarmMotion();
      const nextReduced = prefersReduced && !forceMotion;
      if (nextReduced === reduced) return;
      reduced = nextReduced;
      startLoop();
    };

    const onResize = () => {
      w = canvas.width = Math.max(1, window.innerWidth || 1);
      h = canvas.height = Math.max(1, window.innerHeight || 1);
      if (reduced) {
        try {
          render();
        } catch (err) {
          console.error("Background render error:", err);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.current.y = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointerMove);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("swarm-motion", onMotionChange);
    window.addEventListener("storage", onMotionChange);
    startLoop();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("swarm-motion", onMotionChange);
      window.removeEventListener("storage", onMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        zIndex: 0,
        pointerEvents: "none",
      }}
    />
  );
});
