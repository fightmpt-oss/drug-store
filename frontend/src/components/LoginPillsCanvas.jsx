import React, { useEffect, useRef } from 'react';

const CAPSULE_PALETTES = [
  { top: '#10b981', bottom: '#ffffff', stroke: '#047857' },
  { top: '#0d9488', bottom: '#ecfdf5', stroke: '#0f766e' },
  { top: '#38bdf8', bottom: '#ffffff', stroke: '#0284c7' },
  { top: '#f59e0b', bottom: '#fffbeb', stroke: '#b45309' },
  { top: '#fb7185', bottom: '#fff1f2', stroke: '#be123c' }
];

const TABLET_PALETTES = [
  { fill: '#ffffff', stroke: '#94a3b8', score: '#cbd5e1' },
  { fill: '#d1fae5', stroke: '#10b981', score: '#059669' },
  { fill: '#e0f2fe', stroke: '#38bdf8', score: '#0284c7' },
  { fill: '#fef3c7', stroke: '#f59e0b', score: '#d97706' }
];

const GELCAP_PALETTES = [
  { fill: '#34d399', stroke: '#059669' },
  { fill: '#2dd4bf', stroke: '#0f766e' }
];

const MAX_FALLING_PILLS = 90;
const AMBIENT_COUNT = 16;

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawPill(ctx, p) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);
  ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));

  if (p.kind === 'capsule') {
    const w = p.size * 2.15;
    const h = p.size * 0.96;
    const rx = -w / 2;
    const ry = -h / 2;

    ctx.save();
    drawRoundedRect(ctx, rx, ry, w, h, h / 2);
    ctx.clip();

    ctx.fillStyle = p.palette.top;
    ctx.fillRect(rx - 1, ry - 1, w / 2 + 1, h + 2);
    ctx.fillStyle = p.palette.bottom;
    ctx.fillRect(0, ry - 1, w / 2 + 2, h + 2);

    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    drawRoundedRect(ctx, rx + h * 0.25, ry + h * 0.16, w * 0.66, h * 0.22, h * 0.11);
    ctx.fill();
    ctx.restore();

    ctx.lineWidth = Math.max(0.9, p.size * 0.09);
    ctx.strokeStyle = p.palette.stroke;
    drawRoundedRect(ctx, rx, ry, w, h, h / 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, ry + 0.5);
    ctx.lineTo(0, ry + h - 0.5);
    ctx.lineWidth = Math.max(0.7, p.size * 0.06);
    ctx.strokeStyle = 'rgba(15,23,42,0.18)';
    ctx.stroke();
  } else if (p.kind === 'tablet') {
    const r = p.size * 0.68;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = p.palette.fill;
    ctx.fill();
    ctx.lineWidth = Math.max(0.9, p.size * 0.09);
    ctx.strokeStyle = p.palette.stroke;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-r * 0.62, 0);
    ctx.lineTo(r * 0.62, 0);
    ctx.lineWidth = Math.max(0.8, p.size * 0.09);
    ctx.strokeStyle = p.palette.score;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-r * 0.26, -r * 0.26, r * 0.18, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fill();
  } else {
    const w = p.size * 1.9;
    const h = p.size * 0.92;
    drawRoundedRect(ctx, -w / 2, -h / 2, w, h, h / 2);
    ctx.fillStyle = p.palette.fill;
    ctx.fill();
    ctx.lineWidth = Math.max(0.8, p.size * 0.08);
    ctx.strokeStyle = p.palette.stroke;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    drawRoundedRect(ctx, -w * 0.34, -h * 0.3, w * 0.56, h * 0.22, h * 0.11);
    ctx.fill();
  }

  ctx.restore();
}

function createFallingPill(x, y, burst = false) {
  const roll = Math.random();
  let kind = 'capsule';
  let palette;
  if (roll < 0.6) {
    kind = 'capsule';
    palette = pick(CAPSULE_PALETTES);
  } else if (roll < 0.9) {
    kind = 'tablet';
    palette = pick(TABLET_PALETTES);
  } else {
    kind = 'gelcap';
    palette = pick(GELCAP_PALETTES);
  }

  const speedX = burst ? (Math.random() - 0.5) * 4.4 : (Math.random() - 0.5) * 2.2;
  const speedY = burst ? -2.8 - Math.random() * 2.4 : -1.0 + Math.random() * 1.4;

  return {
    x: x + (Math.random() - 0.5) * 14,
    y: y + (Math.random() - 0.5) * 8,
    vx: speedX,
    vy: speedY,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.09,
    swayAmp: 0.2 + Math.random() * 0.45,
    swayFreq: 0.025 + Math.random() * 0.03,
    swayPhase: Math.random() * Math.PI * 2,
    size: 6.5 + Math.random() * 4.8,
    kind,
    palette,
    age: 0,
    maxAge: 145 + Math.random() * 90,
    alpha: 0.92
  };
}

function createAmbientPill(w, h) {
  const roll = Math.random();
  const kind = roll < 0.65 ? 'capsule' : roll < 0.9 ? 'tablet' : 'gelcap';
  const palette = kind === 'capsule' ? pick(CAPSULE_PALETTES) : kind === 'tablet' ? pick(TABLET_PALETTES) : pick(GELCAP_PALETTES);
  const maxX = w >= 1024 ? w * 0.49 : w;
  return {
    x: Math.random() * maxX,
    y: Math.random() * h,
    vy: 0.16 + Math.random() * 0.24,
    vx: (Math.random() - 0.5) * 0.14,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.008,
    size: 7 + Math.random() * 6,
    kind,
    palette,
    alpha: 0.14 + Math.random() * 0.12
  };
}

export default function LoginPillsCanvas() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const reducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let rafId = 0;
    let lastSpawnAt = 0;
    let lastX = -9999;
    let lastY = -9999;

    const falling = [];
    let ambient = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (ambient.length === 0) {
        ambient = Array.from({ length: AMBIENT_COUNT }, () => createAmbientPill(width, height));
      }
      if (reducedMotion) {
        ctx.clearRect(0, 0, width, height);
        ambient.forEach(p => drawPill(ctx, p));
      }
    };

    const spawn = (x, y, count, burst = false) => {
      if (reducedMotion) return;
      for (let i = 0; i < count; i++) {
        falling.push(createFallingPill(x, y, burst));
      }
      if (falling.length > MAX_FALLING_PILLS) {
        falling.splice(0, falling.length - MAX_FALLING_PILLS);
      }
    };

    const handleMouseMove = (e) => {
      const now = performance.now();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      const distSq = dx * dx + dy * dy;
      if (now - lastSpawnAt < 28 || distSq < 100) return;
      lastSpawnAt = now;
      lastX = e.clientX;
      lastY = e.clientY;
      spawn(e.clientX, e.clientY, Math.random() < 0.45 ? 2 : 1, false);
    };

    const handleMouseDown = (e) => {
      const tag = String(e.target?.tagName || '').toUpperCase();
      if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'LABEL', 'A'].includes(tag)) return;
      if (e.target?.closest?.('button, a, input, select, textarea, label')) return;
      spawn(e.clientX, e.clientY, 6, true);
    };

    const tick = () => {
      ctx.clearRect(0, 0, width, height);

      const maxAmbientX = width >= 1024 ? width * 0.49 : width;
      for (let i = 0; i < ambient.length; i++) {
        const a = ambient[i];
        a.y += a.vy;
        a.x += a.vx;
        a.rot += a.vrot;
        if (a.y > height + 30) {
          a.y = -25;
          a.x = Math.random() * maxAmbientX;
        }
        if (a.x < -30) a.x = maxAmbientX + 20;
        if (a.x > maxAmbientX + 30) a.x = -20;
        drawPill(ctx, a);
      }

      for (let i = falling.length - 1; i >= 0; i--) {
        const p = falling[i];
        p.age += 1;
        p.vy += 0.13;
        p.vx *= 0.992;
        p.x += p.vx + Math.sin(p.age * p.swayFreq + p.swayPhase) * p.swayAmp;
        p.y += p.vy;
        p.rot += p.vrot;

        const lifeRatio = p.age / p.maxAge;
        const bottomFade = p.y > height - 90 ? Math.max(0, (height - p.y) / 90) : 1;
        p.alpha = 0.94 * Math.max(0, 1 - lifeRatio * lifeRatio) * bottomFade;

        if (p.age >= p.maxAge || p.y > height + 40 || p.alpha <= 0.01) {
          falling.splice(i, 1);
          continue;
        }
        drawPill(ctx, p);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    resize();
    window.addEventListener('resize', resize);
    if (!reducedMotion) {
      window.addEventListener('mousemove', handleMouseMove, { passive: true });
      window.addEventListener('mousedown', handleMouseDown, { passive: true });
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mousedown', handleMouseDown);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-[15]"
    />
  );
}
