import React, { useEffect, useRef } from 'react';
import { triggerTactileFeedback } from '../../utils/nativeAndroid';
import { LoungeAudioEngine } from './loungeAudio';
import { StageBridge, StageBurstEvent } from './stageBridge';

interface CinematicStageCanvasProps {
  bridge: StageBridge;
  audio: LoungeAudioEngine;
  ambientVideoSrc?: string;
}

interface DustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  hue: 'gold' | 'cyan' | 'warm';
}

interface BokehOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  color: string;
  depth: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
  color: string;
  gravity: number;
}

interface FloatingNote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  glyph: string;
  color: string;
  wobblePhase: number;
}

interface SoundRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

interface TrailPoint {
  x: number;
  y: number;
  bornAt: number;
}

interface SmokeCloud {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  speed: number;
  alpha: number;
  tint: 'cyan' | 'indigo' | 'amber';
  depth: number;
}

const NOTE_GLYPHS = ['♪', '♫', '♬', '✦'];
const BPM_110_HZ = 110 / 60; // ~1.8333 beats/s

function createSoftSprite(size: number, innerColor: string, midColor: string): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (octx) {
    const half = size / 2;
    const grad = octx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.45, midColor);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
  }
  return off;
}

export function CinematicStageCanvas({
  bridge,
  audio,
  ambientVideoSrc,
}: CinematicStageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    // Sprites pré-renderizados para fumaça e bokeh a 60fps sem custo de shadowBlur
    const smokeCyan = createSoftSprite(256, 'rgba(0, 212, 255, 0.22)', 'rgba(14, 34, 74, 0.12)');
    const smokeIndigo = createSoftSprite(256, 'rgba(42, 68, 138, 0.26)', 'rgba(15, 25, 62, 0.12)');
    const smokeAmber = createSoftSprite(256, 'rgba(245, 158, 11, 0.18)', 'rgba(120, 62, 10, 0.08)');
    const bokehCyan = createSoftSprite(128, 'rgba(0, 212, 255, 0.34)', 'rgba(0, 212, 255, 0.09)');
    const bokehGold = createSoftSprite(128, 'rgba(255, 230, 0, 0.32)', 'rgba(245, 158, 11, 0.09)');

    // Estado da cena
    const smokeClouds: SmokeCloud[] = Array.from({ length: 7 }, (_, i) => ({
      x: (i / 7) * width * 1.4 - width * 0.2,
      y: height * (0.22 + (i % 4) * 0.17),
      scaleX: 280 + (i % 3) * 140,
      scaleY: 120 + (i % 3) * 45,
      speed: (10 + (i % 3) * 7) * (i % 2 === 0 ? 1 : -0.75),
      alpha: 0.42 + (i % 3) * 0.14,
      tint: i % 3 === 0 ? 'cyan' : i % 3 === 1 ? 'indigo' : 'amber',
      depth: 0.35 + (i % 3) * 0.22,
    }));

    const dustCount = width < 640 ? 48 : 76;
    const dustMotes: DustMote[] = Array.from({ length: dustCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 14,
      vy: -6 - Math.random() * 14,
      r: 1.1 + Math.random() * 2.2,
      alpha: 0.25 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      hue: i % 5 === 0 ? 'cyan' : i % 3 === 0 ? 'warm' : 'gold',
    }));

    const bokehOrbs: BokehOrb[] = Array.from({ length: 10 }, (_, i) => ({
      x: i % 2 === 0 ? Math.random() * width * 0.28 : width * (0.72 + Math.random() * 0.28),
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 8,
      vy: -4 - Math.random() * 8,
      r: 36 + Math.random() * 48,
      alpha: 0.16 + Math.random() * 0.2,
      color: i % 2 === 0 ? 'cyan' : 'gold',
      depth: 1.15 + (i % 3) * 0.35,
    }));

    const sparks: SparkParticle[] = [];
    const notes: FloatingNote[] = [];
    const ripples: SoundRipple[] = [];
    const trail: TrailPoint[] = [];

    // Equalizador suave (14 barras por torre lateral)
    const eqBarsLeft = new Float32Array(14).fill(0.25);
    const eqBarsRight = new Float32Array(14).fill(0.25);
    let eqBoost = 0;

    // Paralaxe 3D (ponteiro + giroscópio suavizados)
    let targetParallaxX = 0;
    let targetParallaxY = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let gyroX = 0;
    let gyroY = 0;

    // Holofote inteligente (x, y alvo em coordenadas de tela)
    let heroSpotX = width * 0.5;
    let heroSpotY = height * 0.42;
    let floorPulseAlpha = 0;
    let floorPulseX = width * 0.5;
    let floorPulseColor = '#00D4FF';

    // Controle de toque duplo e arraste no canvas
    let activePointerId: number | null = null;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let lastTrailSparkAt = 0;
    let nextAmbientNoteAt = performance.now() + 900;

    const pushParticlesFrom = (cx: number, cy: number, radius: number, strength: number) => {
      for (let i = 0; i < dustMotes.length; i++) {
        const p = dustMotes[i];
        const dx = p.x - cx;
        const dy = p.y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > 1 && dist < radius) {
          const factor = ((radius - dist) / radius) * strength;
          p.vx += (dx / dist) * factor;
          p.vy += (dy / dist) * factor;
        }
      }
    };

    const spawnSparks = (
      x: number,
      y: number,
      count: number,
      speedMin: number,
      speedMax: number,
      palette: string[]
    ) => {
      for (let i = 0; i < count; i++) {
        if (sparks.length > 260) sparks.shift();
        const angle = Math.random() * Math.PI * 2;
        const spd = speedMin + Math.random() * (speedMax - speedMin);
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd - 20,
          life: 0,
          maxLife: 0.45 + Math.random() * 0.55,
          r: 1.5 + Math.random() * 2.8,
          color: palette[i % palette.length],
          gravity: 160 + Math.random() * 140,
        });
      }
    };

    const spawnNotes = (x: number, y: number, count: number, spread = 55) => {
      const palette = ['#00D4FF', '#FFE600', '#F59E0B', '#67E8F9'];
      for (let i = 0; i < count; i++) {
        if (notes.length > 44) notes.shift();
        notes.push({
          x: x + (Math.random() - 0.5) * 26,
          y: y + (Math.random() - 0.5) * 18,
          vx: (Math.random() - 0.5) * spread,
          vy: -42 - Math.random() * 55,
          life: 0,
          maxLife: 1.4 + Math.random() * 1.1,
          size: 16 + Math.random() * 11,
          glyph: NOTE_GLYPHS[Math.floor(Math.random() * NOTE_GLYPHS.length)],
          color: palette[Math.floor(Math.random() * palette.length)],
          wobblePhase: Math.random() * Math.PI * 2,
        });
      }
    };

    const spawnRipple = (x: number, y: number, color: string, maxRadius = 175) => {
      if (ripples.length > 14) ripples.shift();
      ripples.push({
        x,
        y,
        radius: 10,
        maxRadius,
        alpha: 0.9,
        color,
        lineWidth: 3,
      });
    };

    const handleBurst = (ev: StageBurstEvent) => {
      if (ev.kind === 'tap') {
        spawnRipple(ev.x, ev.y, '#00D4FF', 180);
        spawnRipple(ev.x, ev.y, '#FFE600', 110);
        spawnSparks(ev.x, ev.y, 12, 45, 150, ['#00D4FF', '#FFE600', '#FFFFFF']);
        pushParticlesFrom(ev.x, ev.y, 210, 145);
        floorPulseAlpha = 0.85;
        floorPulseX = ev.x;
        floorPulseColor = '#00D4FF';
        eqBoost = Math.min(1, eqBoost + 0.38);
      } else if (ev.kind === 'mascot') {
        spawnRipple(ev.x, ev.y, '#FFE600', 140);
        spawnNotes(ev.x, ev.y - 24, 5, 90);
        spawnSparks(ev.x, ev.y, 18, 60, 195, ['#FFE600', '#F59E0B', '#00D4FF', '#FFFFFF']);
        floorPulseAlpha = 0.95;
        floorPulseX = ev.x;
        floorPulseColor = '#FFE600';
        eqBoost = Math.min(1, eqBoost + 0.5);
      } else if (ev.kind === 'solo') {
        spawnRipple(ev.x, ev.y, '#FFE600', 220);
        spawnRipple(ev.x, ev.y, '#F59E0B', 150);
        spawnNotes(ev.x, ev.y - 30, 9, 130);
        spawnSparks(ev.x, ev.y, 32, 70, 240, ['#FFE600', '#F59E0B', '#FFFFFF', '#00D4FF']);
        floorPulseAlpha = 1;
        floorPulseX = ev.x;
        floorPulseColor = '#F59E0B';
        eqBoost = 1;
      } else if (ev.kind === 'land') {
        const mult = ev.intensity ?? 0.6;
        spawnRipple(ev.x, ev.y, '#00D4FF', 90 + mult * 70);
        spawnSparks(ev.x, ev.y, Math.round(7 + mult * 10), 40, 135, ['#00D4FF', '#FFE600']);
        floorPulseAlpha = Math.max(floorPulseAlpha, 0.55 * mult);
        floorPulseX = ev.x;
        floorPulseColor = '#00D4FF';
      } else if (ev.kind === 'spontaneous') {
        spawnNotes(ev.x, ev.y - 20, 1, 35);
      } else if (ev.kind === 'party') {
        spawnRipple(ev.x, ev.y, '#FFE600', 280);
        spawnRipple(ev.x, ev.y, '#00D4FF', 220);
        spawnSparks(ev.x, ev.y, 42, 80, 310, ['#FFE600', '#00D4FF', '#F59E0B', '#FFFFFF']);
        spawnNotes(ev.x, ev.y, 8, 160);
        pushParticlesFrom(ev.x, ev.y, 340, 220);
        floorPulseAlpha = 1;
        floorPulseX = ev.x;
        floorPulseColor = '#FFE600';
        eqBoost = 1;
      }
    };

    bridge._onBurst = handleBurst;
    bridge._onPartyDrop = (ox, oy) => {
      handleBurst({
        x: ox ?? width * 0.5,
        y: oy ?? height * 0.35,
        kind: 'party',
      });
    };

    // Giroscópio opcional (Android / iOS onde disponível sem erro)
    const handleDeviceOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.gamma === 'number' && typeof ev.beta === 'number') {
        gyroX = Math.max(-1, Math.min(1, ev.gamma / 28));
        gyroY = Math.max(-1, Math.min(1, (ev.beta - 42) / 30));
      }
    };
    window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
    window.addEventListener('resize', resize);

    // Interação Touch-Anywhere diretamente no canvas (fora do card de login / botões)
    const onPointerDown = (e: PointerEvent) => {
      activePointerId = e.pointerId;
      const x = e.clientX;
      const y = e.clientY;
      const now = performance.now();

      bridge.pointerX = x / Math.max(1, width);
      bridge.pointerY = y / Math.max(1, height);
      bridge.pointerActive = true;
      bridge.lastInteractionAt = now;

      targetParallaxX = (bridge.pointerX - 0.5) * 2;
      targetParallaxY = (bridge.pointerY - 0.5) * 2;

      const isDoubleTap =
        now - lastTapTime < 330 && Math.hypot(x - lastTapX, y - lastTapY) < 68;
      lastTapTime = now;
      lastTapX = x;
      lastTapY = y;

      trail.push({ x, y, bornAt: now });
      if (trail.length > 28) trail.shift();

      if (isDoubleTap) {
        bridge.triggerPartyDrop(x, y);
        bridge.notifyStageTouch({ x, y, isDoubleTap: true });
        audio.playPartyChord();
        triggerTactileFeedback('medium');
        try {
          navigator.vibrate?.([20, 35, 30]);
        } catch {
          // ignore
        }
      } else {
        handleBurst({ x, y, kind: 'tap' });
        bridge.notifyStageTouch({ x, y, isDoubleTap: false });
        audio.playTapPulse();
        triggerTactileFeedback('light');
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const x = e.clientX;
      const y = e.clientY;
      const now = performance.now();

      bridge.pointerX = x / Math.max(1, width);
      bridge.pointerY = y / Math.max(1, height);
      targetParallaxX = (bridge.pointerX - 0.5) * 2;
      targetParallaxY = (bridge.pointerY - 0.5) * 2;

      if (activePointerId === e.pointerId || e.buttons > 0) {
        bridge.pointerActive = true;
        bridge.lastInteractionAt = now;
        eqBoost = Math.min(1, eqBoost + 0.08);

        trail.push({ x, y, bornAt: now });
        if (trail.length > 32) trail.shift();

        if (now - lastTrailSparkAt > 24) {
          lastTrailSparkAt = now;
          spawnSparks(x, y, 2, 18, 72, ['#00D4FF', '#FFE600', '#F59E0B', '#FFFFFF']);
          pushParticlesFrom(x, y, 105, 55);
          audio.playSwipeNote(bridge.pointerY);
        }
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        bridge.pointerActive = false;
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUpOrCancel, { passive: true });
    window.addEventListener('pointercancel', onPointerUpOrCancel, { passive: true });

    // Helper: desenhar feixe volumétrico com Additive Blending
    const drawVolumetricBeam = (
      originX: number,
      originY: number,
      angleRad: number,
      length: number,
      halfSpreadRad: number,
      coreRgba: string,
      midRgba: string,
      edgeRgba: string
    ) => {
      const x1 = originX + Math.sin(angleRad - halfSpreadRad) * length;
      const y1 = originY + Math.cos(angleRad - halfSpreadRad) * length;
      const x2 = originX + Math.sin(angleRad + halfSpreadRad) * length;
      const y2 = originY + Math.cos(angleRad + halfSpreadRad) * length;
      const endX = originX + Math.sin(angleRad) * length;
      const endY = originY + Math.cos(angleRad) * length;

      const grad = ctx.createLinearGradient(originX, originY, endX, endY);
      grad.addColorStop(0, coreRgba);
      grad.addColorStop(0.45, midRgba);
      grad.addColorStop(1, edgeRgba);

      ctx.beginPath();
      ctx.moveTo(originX - 8, originY);
      ctx.lineTo(originX + 8, originY);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x1, y1);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Brilho de lente na fonte do holofote no topo
      const flare = ctx.createRadialGradient(originX, originY + 4, 0, originX, originY + 4, 28);
      flare.addColorStop(0, 'rgba(255,255,255,0.75)');
      flare.addColorStop(0.4, coreRgba);
      flare.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(originX, originY + 4, 28, 0, Math.PI * 2);
      ctx.fill();
    };

    let rafId = 0;
    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const t = now * 0.001;

      const isParty = now < bridge.partyDropUntil;
      const isSolo = now < bridge.mascotSoloUntil;

      // Ritmo musical contínuo de 110 BPM
      const beatPhase = (t * BPM_110_HZ) % 1;
      const beatKick = Math.pow(Math.max(0, 1 - beatPhase * 2.6), 2);
      const groove = 0.5 + 0.5 * Math.sin(t * BPM_110_HZ * Math.PI * 2);
      eqBoost = Math.max(0, eqBoost - dt * 0.72);
      const energy = isParty ? 1 : Math.min(1, 0.25 + eqBoost * 0.75 + beatKick * 0.25);

      // Suaviza paralaxe 3D (ponteiro + giroscópio)
      const desiredPx = Math.max(-1, Math.min(1, targetParallaxX * 0.7 + gyroX * 0.55));
      const desiredPy = Math.max(-1, Math.min(1, targetParallaxY * 0.7 + gyroY * 0.45));
      parallaxX += (desiredPx - parallaxX) * Math.min(1, dt * 5.5);
      parallaxY += (desiredPy - parallaxY) * Math.min(1, dt * 5.5);

      // Camera Breathing (leve flutuação + respiração de lente contínua)
      const breathScale = prefersReducedMotion ? 1 : 1.015 + Math.sin(t * 0.55) * 0.012;
      const breathX = prefersReducedMotion ? 0 : Math.sin(t * 0.37) * 7 - parallaxX * 14;
      const breathY = prefersReducedMotion ? 0 : Math.cos(t * 0.43) * 5 - parallaxY * 10;

      // Chuva de faíscas durante Modo Festa
      if (isParty && Math.random() < dt * 45) {
        spawnSparks(
          Math.random() * width,
          -10,
          1,
          25,
          95,
          ['#FFE600', '#00D4FF', '#F59E0B', '#FFFFFF']
        );
      }

      // Notas musicais ambientes discretas subindo do palco
      if (now > nextAmbientNoteAt && !prefersReducedMotion) {
        nextAmbientNoteAt = now + (isParty ? 320 : 1450 + Math.random() * 1100);
        spawnNotes(
          width * (0.14 + Math.random() * 0.72),
          height * (0.68 + Math.random() * 0.2),
          1,
          28
        );
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // ================= CAMADA 1: ATMOSFERA DE CLUBE VIP NOTURNO =================
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
      bgGrad.addColorStop(0, '#050814');
      bgGrad.addColorStop(0.54, '#0B132B');
      bgGrad.addColorStop(1, '#121C3D');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Aplica Camera Breathing na cena espacial
      ctx.translate(width * 0.5 + breathX, height * 0.5 + breathY);
      ctx.scale(breathScale, breathScale);
      ctx.translate(-width * 0.5, -height * 0.5);

      // Brilho atmosférico central pulsante no ritmo de 110 BPM
      const coreGlow = ctx.createRadialGradient(
        width * 0.5 - parallaxX * 18,
        height * 0.34 - parallaxY * 14,
        10,
        width * 0.5,
        height * 0.42,
        Math.max(width, height) * 0.68
      );
      coreGlow.addColorStop(
        0,
        isParty
          ? `rgba(255, 230, 0, ${0.14 + beatKick * 0.08})`
          : `rgba(0, 212, 255, ${0.09 + beatKick * 0.05})`
      );
      coreGlow.addColorStop(0.55, 'rgba(18, 30, 68, 0.08)');
      coreGlow.addColorStop(1, 'rgba(5, 8, 20, 0)');
      ctx.fillStyle = coreGlow;
      ctx.fillRect(-40, -40, width + 80, height + 80);

      // Nuvens de fumaça / neblina de palco derivando lentamente na horizontal
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < smokeClouds.length; i++) {
        const c = smokeClouds[i];
        if (!prefersReducedMotion) {
          c.x += c.speed * dt;
          if (c.x > width + c.scaleX) c.x = -c.scaleX;
          if (c.x < -c.scaleX) c.x = width + c.scaleX;
        }
        const sprite =
          c.tint === 'cyan' ? smokeCyan : c.tint === 'amber' ? smokeAmber : smokeIndigo;
        ctx.globalAlpha = c.alpha * (isParty ? 1.25 : 1);
        const drawX = c.x - parallaxX * 22 * c.depth;
        const drawY = c.y - parallaxY * 14 * c.depth;
        ctx.drawImage(
          sprite,
          drawX - c.scaleX * 0.5,
          drawY - c.scaleY * 0.5,
          c.scaleX,
          c.scaleY
        );
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // ================= CAMADA 2: ARQUITETURA DE PALCO + EQUALIZADORES 110 BPM =================
      const horizonY = height * 0.66 - parallaxY * 10;
      const floorGrad = ctx.createLinearGradient(0, horizonY, 0, height + 40);
      floorGrad.addColorStop(0, 'rgba(11, 19, 43, 0.92)');
      floorGrad.addColorStop(0.35, 'rgba(9, 15, 34, 0.96)');
      floorGrad.addColorStop(1, 'rgba(4, 7, 18, 1)');
      ctx.fillStyle = floorGrad;
      ctx.fillRect(-40, horizonY, width + 80, height - horizonY + 60);

      // Linha de horizonte luminosa do palco
      const rimGrad = ctx.createLinearGradient(0, horizonY, width, horizonY);
      rimGrad.addColorStop(0, 'rgba(0, 212, 255, 0.05)');
      rimGrad.addColorStop(0.3, 'rgba(0, 212, 255, 0.52)');
      rimGrad.addColorStop(0.5, 'rgba(255, 230, 0, 0.62)');
      rimGrad.addColorStop(0.7, 'rgba(245, 158, 11, 0.52)');
      rimGrad.addColorStop(1, 'rgba(0, 212, 255, 0.05)');
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-40, horizonY);
      ctx.lineTo(width + 40, horizonY);
      ctx.stroke();

      // Grade de piso em perspectiva convergente
      const vanishX = width * 0.5 - parallaxX * 26;
      const vanishY = horizonY - height * 0.24;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-40, horizonY, width + 80, height - horizonY + 60);
      ctx.clip();

      ctx.strokeStyle = isParty ? 'rgba(255, 230, 0, 0.14)' : 'rgba(0, 212, 255, 0.11)';
      ctx.lineWidth = 1;
      const gridCols = 14;
      for (let i = -gridCols; i <= gridCols; i++) {
        const bottomX = vanishX + i * (width * 0.12);
        ctx.beginPath();
        ctx.moveTo(vanishX, vanishY);
        ctx.lineTo(bottomX, height + 50);
        ctx.stroke();
      }
      // Linhas horizontais em profundidade com leve rolagem rítmica
      const horizLines = 7;
      for (let j = 1; j <= horizLines; j++) {
        const p = Math.pow(j / horizLines, 1.85);
        const ly = horizonY + p * (height - horizonY + 25);
        ctx.strokeStyle = `rgba(0, 212, 255, ${0.05 + p * 0.11})`;
        ctx.beginPath();
        ctx.moveTo(-40, ly);
        ctx.lineTo(width + 40, ly);
        ctx.stroke();
      }
      ctx.restore();

      // Duas colunas verticais de Equalizadores de Espectro Musical (esquerda e direita)
      const towerW = Math.min(72, Math.max(36, width * 0.095));
      const towerH = Math.min(250, height * 0.34);
      const towerBottomY = horizonY - 6;
      const towerLeftX = Math.max(10, width * 0.04) - parallaxX * 14;
      const towerRightX = width - towerW - Math.max(10, width * 0.04) - parallaxX * 14;

      const drawEqualizerTower = (
        baseX: number,
        bars: Float32Array,
        sideSign: number
      ) => {
        const count = bars.length;
        const barH = (towerH - (count - 1) * 4) / count;
        for (let i = 0; i < count; i++) {
          const normIdx = i / (count - 1);
          const wave =
            0.35 +
            0.32 * Math.sin(t * BPM_110_HZ * Math.PI * 2 + i * 0.62 * sideSign) +
            0.22 * Math.sin(t * 5.2 + i * 1.15) +
            beatKick * (1 - normIdx * 0.65) * 0.45;
          const targetLevel = Math.max(0.14, Math.min(1, wave * (0.55 + energy * 0.62)));
          bars[i] += (targetLevel - bars[i]) * Math.min(1, dt * (isParty ? 18 : 11));

          const level = bars[i];
          const w = towerW * level;
          const y = towerBottomY - (i + 1) * (barH + 4);
          const x = sideSign > 0 ? baseX : baseX + (towerW - w);

          const color =
            normIdx > 0.72
              ? '#FFE600'
              : normIdx > 0.4
                ? '#F59E0B'
                : '#00D4FF';

          ctx.fillStyle = color;
          ctx.globalAlpha = 0.22 + level * 0.45;
          ctx.beginPath();
          ctx.roundRect(x, y, w, barH, 3);
          ctx.fill();

          // Reflexo suave espelhado no piso do palco
          const reflY = horizonY + 8 + i * (barH * 0.42 + 2);
          if (reflY < height) {
            ctx.globalAlpha = (0.07 + level * 0.09) * (1 - normIdx * 0.7);
            ctx.fillRect(x, reflY, w, barH * 0.36);
          }
        }
        ctx.globalAlpha = 1;
      };

      drawEqualizerTower(towerLeftX, eqBarsLeft, 1);
      drawEqualizerTower(towerRightX, eqBarsRight, -1);

      // ================= CAMADA 3: HOLOFOTES VOLUMÉTRICOS (ADDITIVE BLENDING) =================
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const beamLen = Math.hypot(width, height) * 1.15;
      const sweepSpeed = prefersReducedMotion ? 0.12 : isParty ? 1.85 : 0.48;

      // 3 feixes volumétricos varrendo o palco ao vivo
      const leftAngle = 0.28 + Math.sin(t * sweepSpeed) * 0.24 - parallaxX * 0.08;
      const rightAngle = -0.28 + Math.cos(t * sweepSpeed * 0.92) * 0.24 - parallaxX * 0.08;
      const centerAngle = Math.sin(t * sweepSpeed * 0.7 + 1.1) * 0.2 - parallaxX * 0.06;

      drawVolumetricBeam(
        width * 0.16 - parallaxX * 16,
        -12,
        leftAngle,
        beamLen,
        0.13,
        'rgba(0, 212, 255, 0.26)',
        'rgba(0, 212, 255, 0.08)',
        'rgba(0, 212, 255, 0)'
      );
      drawVolumetricBeam(
        width * 0.84 - parallaxX * 16,
        -12,
        rightAngle,
        beamLen,
        0.13,
        'rgba(245, 158, 11, 0.25)',
        'rgba(245, 158, 11, 0.08)',
        'rgba(245, 158, 11, 0)'
      );
      drawVolumetricBeam(
        width * 0.5 - parallaxX * 12,
        -12,
        centerAngle,
        beamLen * 0.95,
        0.11,
        'rgba(255, 230, 0, 0.18)',
        'rgba(255, 230, 0, 0.055)',
        'rgba(255, 230, 0, 0)'
      );

      // Holofote Principal Inteligente (trava no PiuKê no solo/arraste ou acompanha toque/dedo)
      const recentlyTouched = now - bridge.lastInteractionAt < 2600;
      let desiredSpotX = width * 0.5 + Math.sin(t * 0.65) * width * 0.14;
      let desiredSpotY = height * 0.4;
      let spotTint: 'gold' | 'cyan' = 'cyan';

      if ((isSolo || bridge.mascotDragging) && bridge.mascotReady) {
        desiredSpotX = bridge.mascotX;
        desiredSpotY = bridge.mascotY;
        spotTint = 'gold';
      } else if (bridge.pointerActive || recentlyTouched) {
        desiredSpotX = bridge.pointerX * width;
        desiredSpotY = bridge.pointerY * height;
        spotTint = isParty ? 'gold' : 'cyan';
      } else if (bridge.mascotReady) {
        desiredSpotX = bridge.mascotX;
        desiredSpotY = bridge.mascotY;
        spotTint = 'gold';
      }

      heroSpotX += (desiredSpotX - heroSpotX) * Math.min(1, dt * 8);
      heroSpotY += (desiredSpotY - heroSpotY) * Math.min(1, dt * 8);

      const heroOriginX = width * 0.5;
      const heroAngle = Math.atan2(heroSpotX - heroOriginX, Math.max(80, heroSpotY + 24));
      const heroSpread = isSolo ? 0.115 : bridge.pointerActive ? 0.125 : 0.1;

      drawVolumetricBeam(
        heroOriginX,
        -16,
        heroAngle,
        beamLen,
        heroSpread,
        spotTint === 'gold'
          ? `rgba(255, 230, 0, ${isSolo ? 0.38 : 0.24})`
          : `rgba(0, 212, 255, ${bridge.pointerActive ? 0.34 : 0.22})`,
        spotTint === 'gold' ? 'rgba(245, 158, 11, 0.11)' : 'rgba(0, 212, 255, 0.1)',
        'rgba(0, 0, 0, 0)'
      );

      // Reflexo dinâmico dos holofotes no piso do palco
      const drawFloorPool = (cx: number, rX: number, rY: number, color: string) => {
        const g = ctx.createRadialGradient(cx, horizonY + rY * 0.55, 4, cx, horizonY + rY * 0.55, rX);
        g.addColorStop(0, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.scale(1, rY / rX);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, (horizonY + rY * 0.55) * (rX / rY), rX, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      drawFloorPool(
        width * 0.5 + Math.sin(leftAngle) * width * 0.35,
        160,
        42,
        `rgba(0, 212, 255, ${0.14 + groove * 0.07})`
      );
      drawFloorPool(
        width * 0.5 + Math.sin(rightAngle) * width * 0.35,
        160,
        42,
        `rgba(245, 158, 11, ${0.14 + groove * 0.07})`
      );
      drawFloorPool(
        heroSpotX,
        190,
        52,
        spotTint === 'gold'
          ? `rgba(255, 230, 0, ${isSolo ? 0.26 : 0.15})`
          : `rgba(0, 212, 255, ${bridge.pointerActive ? 0.24 : 0.12})`
      );

      if (floorPulseAlpha > 0.01) {
        drawFloorPool(
          floorPulseX,
          220,
          60,
          floorPulseColor === '#FFE600'
            ? `rgba(255, 230, 0, ${floorPulseAlpha * 0.34})`
            : floorPulseColor === '#F59E0B'
              ? `rgba(245, 158, 11, ${floorPulseAlpha * 0.34})`
              : `rgba(0, 212, 255, ${floorPulseAlpha * 0.34})`
        );
        floorPulseAlpha = Math.max(0, floorPulseAlpha - dt * 1.4);
      }

      // Lasers de Show do Modo Festa (3.5s no toque duplo)
      if (isParty) {
        const remaining = (bridge.partyDropUntil - now) / 3500;
        const laserAlpha = Math.min(1, remaining * 3) * 0.65;
        const laserColors = ['#00D4FF', '#FFE600', '#F59E0B', '#38BDF8'];
        for (let i = 0; i < 6; i++) {
          const ox = i % 2 === 0 ? width * 0.08 : width * 0.92;
          const baseAng = i % 2 === 0 ? 0.65 : -0.65;
          const ang = baseAng + Math.sin(t * (3.6 + i * 0.7) + i) * 0.55;
          const ex = ox + Math.sin(ang) * beamLen;
          const ey = Math.cos(ang) * beamLen;

          ctx.strokeStyle = laserColors[i % laserColors.length];
          ctx.globalAlpha = laserAlpha;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(ox, -6);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          ctx.lineWidth = 8;
          ctx.globalAlpha = laserAlpha * 0.2;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // ================= CAMADA 4: PARTÍCULAS VIVAS, NOTAS E BOKEH DE CINEMA =================
      // Poeira dourada atravessando os feixes de luz
      for (let i = 0; i < dustMotes.length; i++) {
        const p = dustMotes[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(0.92, dt * 60);
        p.vy += (-10 - p.vy) * dt * 0.4;

        if (p.y < -10) {
          p.y = height + 10;
          p.x = Math.random() * width;
        }
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;

        // Brilha mais quando perto do holofote principal
        const distSpot = Math.abs(p.x - heroSpotX);
        const spotBoost = distSpot < 130 ? 1 + (1 - distSpot / 130) * 0.9 : 1;
        const twinkle = 0.6 + 0.4 * Math.sin(t * 2.4 + p.phase);
        const alpha = Math.min(1, p.alpha * twinkle * spotBoost);

        ctx.fillStyle =
          p.hue === 'cyan'
            ? `rgba(103, 232, 249, ${alpha})`
            : p.hue === 'warm'
              ? `rgba(245, 158, 11, ${alpha})`
              : `rgba(255, 230, 0, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Notas musicais translúcidas subindo
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i];
        n.life += dt;
        if (n.life >= n.maxLife) {
          notes.splice(i, 1);
          continue;
        }
        const progress = n.life / n.maxLife;
        n.x += (n.vx + Math.sin(t * 3.5 + n.wobblePhase) * 18) * dt;
        n.y += n.vy * dt;
        n.vx *= 0.98;

        const alpha =
          progress < 0.2 ? progress / 0.2 : Math.max(0, 1 - (progress - 0.2) / 0.8);
        ctx.globalAlpha = alpha * 0.85;
        ctx.font = `700 ${Math.round(n.size)}px system-ui, sans-serif`;
        ctx.fillStyle = n.color;
        ctx.fillText(n.glyph, n.x, n.y);
      }
      ctx.globalAlpha = 1;

      // ================= CAMADA 5: REAÇÕES INSTANTÂNEAS (ONDAS, RASTRO E FAÍSCAS) =================
      // Ondas sonoras concêntricas (ripples)
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.radius += (rp.maxRadius - rp.radius) * Math.min(1, dt * 6.5) + dt * 55;
        rp.alpha -= dt * 1.45;
        if (rp.alpha <= 0.01) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = rp.color;
        ctx.globalAlpha = rp.alpha * 0.78;
        ctx.lineWidth = Math.max(1, rp.lineWidth * rp.alpha);
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Rastro fluido neon/dourado do dedo (ribbon)
      const trailMaxAge = 420;
      while (trail.length > 0 && now - trail[0].bornAt > trailMaxAge) {
        trail.shift();
      }
      if (trail.length > 1) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          const ageNorm = 1 - (now - p1.bornAt) / trailMaxAge;
          if (ageNorm <= 0) continue;
          ctx.strokeStyle = i % 2 === 0 ? '#00D4FF' : '#FFE600';
          ctx.globalAlpha = ageNorm * 0.65;
          ctx.lineWidth = Math.max(1.5, ageNorm * 9);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Faíscas com física
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        s.vy += s.gravity * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const alpha = 1 - s.life / s.maxLife;
        ctx.fillStyle = s.color;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * (0.4 + alpha * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Bokeh desfocado em primeiro plano nas bordas da tela
      for (let i = 0; i < bokehOrbs.length; i++) {
        const b = bokehOrbs[i];
        if (!prefersReducedMotion) {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.y < -b.r) {
            b.y = height + b.r;
            b.x =
              i % 2 === 0
                ? Math.random() * width * 0.28
                : width * (0.72 + Math.random() * 0.28);
          }
        }
        const bx = b.x - parallaxX * 28 * b.depth;
        const by = b.y - parallaxY * 20 * b.depth;
        ctx.globalAlpha = b.alpha;
        const sprite = b.color === 'cyan' ? bokehCyan : bokehGold;
        ctx.drawImage(sprite, bx - b.r, by - b.r, b.r * 2, b.r * 2);
      }
      ctx.globalAlpha = 1;

      // Flash suave de abertura dos holofotes ao sair do vídeo de introdução
      if (bridge.revealFlashStart > 0) {
        const elapsed = (now - bridge.revealFlashStart) / 750;
        if (elapsed >= 0 && elapsed < 1) {
          const flashAlpha = Math.pow(1 - elapsed, 2) * 0.45;
          const flashGrad = ctx.createRadialGradient(
            width * 0.5,
            height * 0.22,
            20,
            width * 0.5,
            height * 0.35,
            Math.max(width, height) * 0.85
          );
          flashGrad.addColorStop(0, `rgba(255, 245, 200, ${flashAlpha})`);
          flashGrad.addColorStop(0.45, `rgba(0, 212, 255, ${flashAlpha * 0.55})`);
          flashGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = flashGrad;
          ctx.fillRect(-40, -40, width + 80, height + 80);
        }
      }

      ctx.restore(); // fecha Additive Blending
      ctx.restore(); // fecha transform/breathing

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('deviceorientation', handleDeviceOrientation);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      bridge._onBurst = null;
      bridge._onPartyDrop = null;
    };
  }, [bridge, audio]);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden bg-[#050814]">
      {ambientVideoSrc && (
        <video
          src={ambientVideoSrc}
          autoPlay
          muted
          loop
          playsInline
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 w-full h-full object-cover opacity-20 mix-blend-screen"
        />
      )}
      <canvas
        ref={canvasRef}
        aria-label="Palco cinematográfico interativo do PiuKê. Toque ou deslize para criar ondas de luz e faíscas."
        className="fixed inset-0 w-full h-full block touch-none select-none cursor-pointer"
      />
    </div>
  );
}
