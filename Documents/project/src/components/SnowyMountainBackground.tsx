import React, { useEffect, useRef } from "react";

type Flake = { x: number; y: number; r: number; vx: number; vy: number; layer: number };
type Puff = { x: number; y: number; vx: number; vy: number; life: number; maxLife: number; r: number };

export const SnowyMountainBackground = React.memo(function SnowyMountainBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = (canvas.width = window.innerWidth);
    let h = (canvas.height = window.innerHeight);
    let raf = 0;
    let t = 0;

    const flakes: Flake[] = Array.from({ length: 140 }, () => {
      const layer = Math.random() < 0.5 ? 1 : Math.random() < 0.8 ? 2 : 3;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        r: layer === 1 ? 1.2 : layer === 2 ? 2 : 3.2,
        vx: (Math.random() - 0.5) * 0.4 * layer,
        vy: (0.4 + Math.random() * 0.8) * layer,
        layer,
      };
    });

    const puffs: Puff[] = [];
    let lastBurstPhase = -1;

    const spawnSnowBurst = (x: number, y: number) => {
      for (let i = 0; i < 8; i++) {
        puffs.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 2.4,
          vy: -Math.random() * 2.2 - 0.5,
          life: 0,
          maxLife: 40 + Math.random() * 30,
          r: 1.5 + Math.random() * 2.5,
        });
      }
    };

    const drawMountainLayer = (
      baseY: number,
      amp: number,
      offsetX: number,
      fill: string,
      snowCap: string
    ) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      const step = 80;
      const peakPoints: { x: number; y: number }[] = [];
      for (let x = 0; x <= w + step; x += step) {
        const y =
          baseY -
          Math.abs(Math.sin((x + offsetX) * 0.004)) * amp -
          Math.cos((x + offsetX) * 0.011) * (amp * 0.35);
        ctx.lineTo(x, y);
        peakPoints.push({ x, y });
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.strokeStyle = snowCap;
      ctx.lineWidth = 2;
      ctx.beginPath();
      peakPoints.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    };

    const drawCharacter = (
      x: number,
      y: number,
      bob: number,
      armAngle: number,
      accent = "#22d3ee"
    ) => {
      ctx.save();
      ctx.translate(x, y + bob);

      // shadow on snow
      ctx.fillStyle = "rgba(2, 6, 12, 0.45)";
      ctx.beginPath();
      ctx.ellipse(0, 16, 14, 4, 0, 0, Math.PI * 2);
      ctx.fill();

      // body / parka silhouette
      ctx.fillStyle = "#0b1f33";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-9, -10, 18, 22, 6);
      ctx.fill();
      ctx.stroke();

      // scarf glow
      ctx.fillStyle = accent;
      ctx.fillRect(-7, -10, 14, 3);

      // head / hood
      ctx.fillStyle = "#132c47";
      ctx.beginPath();
      ctx.arc(0, -18, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // animated arm reaching toward snow
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(8, -2);
      ctx.lineTo(8 + Math.cos(armAngle) * 12, -2 + Math.sin(armAngle) * 10);
      ctx.stroke();
      ctx.restore();
    };

    const drawSnowmanAndPlay = (time: number) => {
      const groundY = h * 0.91;
      const originX = Math.max(120, w * 0.14);

      // Build cycle: 0..1 roll snowball, 1..2 stack middle, 2..3 stack head, 3..4 celebrate
      const cycle = (time * 0.25) % 4;
      const baseR = 20;
      const midR = 14;
      const headR = 10;
      const baseX = originX + 90;
      const baseY = groundY - baseR;

      // Base snowball
      ctx.fillStyle = "#dbeafe";
      ctx.beginPath();
      ctx.arc(baseX, baseY, baseR, 0, Math.PI * 2);
      ctx.fill();

      // Middle snowball drops in during cycle 1..2
      if (cycle > 1) {
        const drop = Math.min(1, cycle - 1);
        const my = groundY - baseR * 2 - midR + (1 - drop) * -30;
        ctx.beginPath();
        ctx.arc(baseX, my, midR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Head snowball during cycle 2..4
      if (cycle > 2) {
        const drop = Math.min(1, cycle - 2);
        const hy = groundY - baseR * 2 - midR * 2 - headR + (1 - drop) * -30;
        ctx.beginPath();
        ctx.arc(baseX, hy, headR, 0, Math.PI * 2);
        ctx.fill();
        // eyes + carrot
        ctx.fillStyle = "#0b1f33";
        ctx.beginPath();
        ctx.arc(baseX - 3, hy - 2, 1.4, 0, Math.PI * 2);
        ctx.arc(baseX + 3, hy - 2, 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.moveTo(baseX, hy + 1);
        ctx.lineTo(baseX + 7, hy + 2);
        ctx.lineTo(baseX, hy + 4);
        ctx.fill();
      }

      // Character 1 rolling a mini snowball
      const rollX = originX + Math.sin(time * 1.8) * 18;
      const rollY = groundY - 6;
      const smallSnowR = 7 + ((time * 4) % 6);
      ctx.fillStyle = "#e0f2fe";
      ctx.beginPath();
      ctx.arc(rollX + 18, rollY, smallSnowR * 0.6, 0, Math.PI * 2);
      ctx.fill();

      drawCharacter(originX, groundY - 16, Math.sin(time * 3) * 2, Math.sin(time * 4), "#22d3ee");

      // Character 2 on the right tossing snow
      const char2X = baseX + 70;
      drawCharacter(
        char2X,
        groundY - 16,
        Math.abs(Math.sin(time * 2.5 + 1)) * 3,
        Math.sin(time * 5 + 2),
        "#34d399"
      );

      // Periodic snow burst toss (once per phase)
      const burstPhase = Math.floor(time * 1.2) % 6;
      if (burstPhase === 0 && lastBurstPhase !== 0 && !reduced) {
        spawnSnowBurst(char2X - 10, groundY - 32);
      }
      lastBurstPhase = burstPhase;

      // Draw snow puffs
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.05;
        p.life++;
        if (p.life >= p.maxLife) {
          puffs.splice(i, 1);
          continue;
        }
        const alpha = 1 - p.life / p.maxLife;
        ctx.fillStyle = `rgba(224, 242, 254, ${alpha * 0.85})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const render = () => {
      // 1. Deep arctic night sky gradient
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#03060c");
      sky.addColorStop(0.45, "#071426");
      sky.addColorStop(0.8, "#0d2138");
      sky.addColorStop(1, "#132a44");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // 2. Cold cyan moon glow
      const moonX = w * 0.82 + pointer.current.x * 6;
      const moonY = h * 0.18 + pointer.current.y * 4;
      const glow = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, 220);
      glow.addColorStop(0, "rgba(125, 211, 252, 0.35)");
      glow.addColorStop(0.3, "rgba(34, 211, 238, 0.12)");
      glow.addColorStop(1, "rgba(3, 6, 12, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // 3. Parallax mountain layers
      drawMountainLayer(
        h * 0.68,
        h * 0.18,
        pointer.current.x * 12,
        "#0b1b2e",
        "rgba(125, 211, 252, 0.22)"
      );
      drawMountainLayer(
        h * 0.78,
        h * 0.14,
        -pointer.current.x * 20 + 120,
        "#10263e",
        "rgba(186, 230, 253, 0.28)"
      );
      drawMountainLayer(
        h * 0.88,
        h * 0.08,
        pointer.current.x * 28 + 240,
        "#163452",
        "rgba(224, 242, 254, 0.35)"
      );

      // 4. Snowy foreground bank
      ctx.fillStyle = "#1b3b5c";
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(0, h * 0.9);
      ctx.quadraticCurveTo(w * 0.5, h * 0.86, w, h * 0.91);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // 5. Animated characters building snowman
      drawSnowmanAndPlay(t);

      // 6. Drifting snowflakes
      for (const f of flakes) {
        if (!reduced) {
          f.x += f.vx + Math.sin((t + f.y * 0.01) * 1.5) * 0.3;
          f.y += f.vy;
          if (f.y > h) {
            f.y = -4;
            f.x = Math.random() * w;
          }
          if (f.x > w) f.x = 0;
          if (f.x < 0) f.x = w;
        }
        ctx.fillStyle = `rgba(224, 242, 254, ${0.22 + f.layer * 0.18})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = () => {
      if (!reduced) t += 0.016;
      render();
      if (!reduced) raf = requestAnimationFrame(loop);
    };

    const onResize = () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
      if (reduced) render();
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.current.y = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointerMove);
    loop();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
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
