import React, { useEffect, useRef, useState } from 'react';
import { APP_CONFIG } from '../../config/piukeConfig';
import { CustomMediaSlot } from '../../utils/customMediaStore';
import { triggerTactileFeedback } from '../../utils/nativeAndroid';
import { LoungeAudioEngine } from './loungeAudio';
import { MASCOT_TRANSPARENT_PNG, StageBridge } from './stageBridge';

interface LivingMascotLayerProps {
  bridge: StageBridge;
  audio: LoungeAudioEngine;
  isInputFocused: boolean;
  customMedia?: Partial<Record<CustomMediaSlot, string>>;
}

const GRAVITY = 1850; // px/s²
const BPM_110_HZ = 110 / 60;
const MASCOT_HALF_W = 46;
const MASCOT_FOOT_OFFSET = 44; // distância do centro visual até a sola dos pés

export function LivingMascotLayer({
  bridge,
  audio,
  isInputFocused,
  customMedia,
}: LivingMascotLayerProps) {
  const mascotWrapRef = useRef<HTMLDivElement | null>(null);
  const mascotBodyRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);

  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [soloActive, setSoloActive] = useState(false);

  const isInputFocusedRef = useRef(isInputFocused);
  isInputFocusedRef.current = isInputFocused;

  const bubbleTimerRef = useRef<number | null>(null);

  const showBubble = (text: string, durationMs = 2400) => {
    setBubbleText(text);
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleText(null);
    }, durationMs);
  };

  // Estado de física em ref para rodar 60fps liso sem re-renders React
  const physRef = useRef({
    x: typeof window !== 'undefined' ? window.innerWidth * 0.5 : 190,
    y: typeof window !== 'undefined' ? window.innerHeight * 0.34 : 240,
    vx: 0,
    vy: 0,
    facing: 1, // 1 = direita, -1 = esquerda
    tiltDeg: 0,
    spinDeg: 0,
    spinVel: 0,
    squashX: 1,
    squashY: 1,
    isDragging: false,
    pointerId: null as number | null,
    dragStartX: 0,
    dragStartY: 0,
    dragOffsetX: 0,
    dragOffsetY: 0,
    dragMoved: false,
    lastSampleX: 0,
    lastSampleY: 0,
    lastSampleTime: 0,
    tapTimestamps: [] as number[],
    soloUntil: 0,
    nextAutoHopAt: performance.now() + 2600,
    nextSpontaneousNoteAt: performance.now() + 3400,
    initialized: false,
  });

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
    };
  }, []);

  // Reage a toques em qualquer ponto do fundo (olha e dá pulinho animado naquela direção)
  useEffect(() => {
    bridge._onStageTouch = ({ x, y, isDoubleTap }) => {
      const p = physRef.current;
      if (p.isDragging) return;

      const dx = x - p.x;
      if (Math.abs(dx) > 12) {
        p.facing = dx >= 0 ? 1 : -1;
      }

      if (isDoubleTap) {
        p.vy = -540;
        p.vx = Math.max(-240, Math.min(240, dx * 0.45));
        p.spinVel = 520 * p.facing;
        p.squashX = 0.86;
        p.squashY = 1.18;
        showBubble('Modo Festa ativado!', 3000);
        return;
      }

      if (!isInputFocusedRef.current) {
        // Pulinho curioso na direção do toque
        const bounds = bridge.cardBounds;
        const floorY = bounds ? bounds.top - MASCOT_FOOT_OFFSET : window.innerHeight * 0.42;
        const nearFloor = p.y >= floorY - 14;
        if (nearFloor) {
          p.vy = y < p.y ? -380 : -260;
          p.vx = Math.max(-210, Math.min(210, dx * 0.65));
          p.squashX = 0.88;
          p.squashY = 1.14;
        }
      }
    };

    return () => {
      bridge._onStageTouch = null;
    };
  }, [bridge]);

  // Loop de física 60fps
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const t = now * 0.001;

      const p = physRef.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const card = bridge.cardBounds;

      // Chão principal = borda superior do card de login (ou fallback responsivo)
      const stageFloorY = card
        ? Math.max(108, card.top - MASCOT_FOOT_OFFSET + 6)
        : Math.max(120, vh * 0.42);
      const perchLeft = card ? card.left + 44 : Math.max(52, vw * 0.18);
      const perchRight = card ? card.right - 44 : Math.min(vw - 52, vw * 0.82);
      const perchCenterX = card ? card.left + card.width * 0.5 : vw * 0.5;

      if (!p.initialized) {
        p.x = perchCenterX;
        p.y = stageFloorY - 24;
        p.initialized = true;
      }

      const isSolo = now < p.soloUntil;
      const isParty = now < bridge.partyDropUntil;
      if (!isSolo && soloActive) {
        setSoloActive(false);
      }

      const beatPhase = (t * BPM_110_HZ) % 1;
      const beatBounce = Math.abs(Math.sin(beatPhase * Math.PI));

      if (!p.isDragging) {
        if (isInputFocusedRef.current) {
          // Modo foco no login: pousa e observa atentamente sobre a borda superior do card
          const targetX = perchCenterX;
          const targetY = stageFloorY + 6;
          p.x += (targetX - p.x) * Math.min(1, dt * 8);
          p.y += (targetY - p.y) * Math.min(1, dt * 10);
          p.vx *= 0.82;
          p.vy *= 0.82;
          p.tiltDeg += (0 - p.tiltDeg) * Math.min(1, dt * 10);
        } else {
          // Gravidade real
          p.vy += GRAVITY * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          // Atrito suave no ar
          p.vx *= Math.pow(0.985, dt * 60);

          // Colisão elástica nas bordas laterais da tela
          const minX = MASCOT_HALF_W;
          const maxX = vw - MASCOT_HALF_W;
          if (p.x < minX) {
            p.x = minX;
            p.vx = Math.abs(p.vx) * 0.72;
            p.facing = 1;
            p.squashX = 0.82;
            p.squashY = 1.18;
            if (Math.abs(p.vx) > 90) audio.playBounceThud(0.45);
          } else if (p.x > maxX) {
            p.x = maxX;
            p.vx = -Math.abs(p.vx) * 0.72;
            p.facing = -1;
            p.squashX = 0.82;
            p.squashY = 1.18;
            if (Math.abs(p.vx) > 90) audio.playBounceThud(0.45);
          }

          // Teto seguro
          const minY = 58;
          if (p.y < minY) {
            p.y = minY;
            p.vy = Math.abs(p.vy) * 0.45;
          }

          // Chão do palco = borda superior do card de login (ou chão inferior se arremessado para os lados)
          const overCard = card
            ? p.x >= card.left - 12 && p.x <= card.right + 12
            : true;
          const localFloorY = overCard ? stageFloorY : vh - 70;

          if (p.y >= localFloorY) {
            const impactSpeed = p.vy;
            p.y = localFloorY;

            if (impactSpeed > 180) {
              // Quique elástico + squash & stretch!
              p.vy = -impactSpeed * 0.46;
              p.vx *= 0.78;
              const intensity = Math.min(1, impactSpeed / 780);
              p.squashX = 1 + intensity * 0.28;
              p.squashY = 1 - intensity * 0.24;
              bridge.emitBurst({
                x: p.x,
                y: localFloorY + MASCOT_FOOT_OFFSET - 4,
                kind: 'land',
                intensity,
              });
              audio.playBounceThud(intensity);
            } else {
              p.vy = 0;
              p.vx *= Math.pow(0.84, dt * 60);

              // Se caiu nas laterais fora do card, pula de volta para cima do palco do login
              if (!overCard) {
                p.vy = -520;
                p.vx = (perchCenterX - p.x) * 1.45;
                p.facing = perchCenterX >= p.x ? 1 : -1;
              } else {
                // Mantém dentro da borda superior do card quando em repouso
                if (p.x < perchLeft) p.vx += (perchLeft - p.x) * 4 * dt;
                if (p.x > perchRight) p.vx -= (p.x - perchRight) * 4 * dt;

                // Solo ou Festa: pulinhos ritmados contínuos + notas!
                if (isSolo || isParty) {
                  p.vy = -340 - Math.random() * 110;
                  p.vx = (Math.random() - 0.5) * 140;
                  p.facing = p.vx >= 0 ? 1 : -1;
                  p.squashX = 0.88;
                  p.squashY = 1.16;
                  bridge.emitBurst({ x: p.x, y: p.y - 16, kind: 'spontaneous' });
                } else if (now > p.nextAutoHopAt) {
                  // Autonomia contínua: pulinho curto no ritmo de 110 BPM
                  p.nextAutoHopAt = now + 2400 + Math.random() * 2200;
                  p.vy = -230 - Math.random() * 75;
                  const targetX = perchLeft + Math.random() * Math.max(20, perchRight - perchLeft);
                  p.vx = Math.max(-130, Math.min(130, (targetX - p.x) * 0.9));
                  p.facing = p.vx >= 0 ? 1 : -1;
                  p.squashX = 0.9;
                  p.squashY = 1.12;
                }
              }
            }
          }

          // Inclinação dinâmica proporcional à velocidade horizontal
          const targetTilt = Math.max(-18, Math.min(18, p.vx * 0.045));
          p.tiltDeg += (targetTilt - p.tiltDeg) * Math.min(1, dt * 10);
        }
      }

      // Notas musicais espontâneas ocasionais do mascote vivo
      if (now > p.nextSpontaneousNoteAt && !p.isDragging) {
        p.nextSpontaneousNoteAt = now + (isSolo ? 420 : 3200 + Math.random() * 2600);
        bridge.emitBurst({ x: p.x + p.facing * 18, y: p.y - 26, kind: 'spontaneous' });
      }

      // Recuperação elástica do squash & stretch e giro de pulo feliz
      p.squashX += (1 - p.squashX) * Math.min(1, dt * 13);
      p.squashY += (1 - p.squashY) * Math.min(1, dt * 13);
      if (Math.abs(p.spinVel) > 2) {
        p.spinDeg += p.spinVel * dt;
        p.spinVel *= Math.pow(0.88, dt * 60);
      } else {
        p.spinDeg *= Math.pow(0.82, dt * 60);
      }

      // Respiração orgânica + micro-groove 110 BPM quando apoiado no palco
      const onFloor = Math.abs(p.vy) < 15 && !p.isDragging;
      const idleBreathY = onFloor ? -beatBounce * (isInputFocusedRef.current ? 2 : 5.5) : 0;
      const idleBreathScale = onFloor ? 1 + Math.sin(t * 3.1) * 0.022 : 1;

      const finalScaleX = p.squashX * idleBreathScale * (p.isDragging ? 1.08 : isInputFocusedRef.current ? 0.9 : 1) * p.facing;
      const finalScaleY = p.squashY * idleBreathScale * (p.isDragging ? 1.08 : isInputFocusedRef.current ? 0.9 : 1);
      const finalRot = p.tiltDeg + p.spinDeg;

      // Publica posição ao vivo no bridge para o holofote inteligente do Canvas
      bridge.mascotX = p.x;
      bridge.mascotY = p.y + idleBreathY;
      bridge.mascotVx = p.vx;
      bridge.mascotVy = p.vy;
      bridge.mascotDragging = p.isDragging;
      bridge.mascotSoloUntil = p.soloUntil;
      bridge.mascotReady = true;

      // Aplica transforms GPU-only diretamente nos elementos DOM (zero re-render React!)
      if (mascotWrapRef.current) {
        mascotWrapRef.current.style.transform = `translate3d(${p.x}px, ${p.y + idleBreathY}px, 0)`;
      }
      if (mascotBodyRef.current) {
        mascotBodyRef.current.style.transform = `rotate(${finalRot.toFixed(2)}deg) scale(${finalScaleX.toFixed(3)}, ${finalScaleY.toFixed(3)})`;
      }
      if (shadowRef.current) {
        const heightAboveFloor = Math.max(0, stageFloorY - p.y);
        const sScale = Math.max(0.35, 1 - heightAboveFloor / 320);
        const sAlpha = Math.max(0.12, 0.58 * sScale);
        shadowRef.current.style.transform = `translate3d(${p.x}px, ${stageFloorY + MASCOT_FOOT_OFFSET - 4}px, 0) scale(${sScale.toFixed(3)}, 1)`;
        shadowRef.current.style.opacity = sAlpha.toFixed(3);
      }
      if (auraRef.current) {
        auraRef.current.style.opacity = isSolo
          ? '0.95'
          : p.isDragging
            ? '0.75'
            : isParty
              ? '0.8'
              : '0.42';
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [bridge, audio, soloActive]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    const p = physRef.current;
    const now = performance.now();
    p.isDragging = true;
    p.pointerId = e.pointerId;
    p.dragStartX = e.clientX;
    p.dragStartY = e.clientY;
    p.dragOffsetX = p.x - e.clientX;
    p.dragOffsetY = p.y - e.clientY;
    p.dragMoved = false;
    p.vx = 0;
    p.vy = 0;
    p.lastSampleX = e.clientX;
    p.lastSampleY = e.clientY;
    p.lastSampleTime = now;
    p.squashX = 0.92;
    p.squashY = 1.1;

    bridge.lastInteractionAt = now;
    triggerTactileFeedback('light');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = physRef.current;
    if (!p.isDragging || p.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const now = performance.now();
    const dt = Math.max(0.008, (now - p.lastSampleTime) / 1000);
    const moveDist = Math.hypot(e.clientX - p.dragStartX, e.clientY - p.dragStartY);
    if (moveDist > 8) {
      p.dragMoved = true;
    }

    const vx = (e.clientX - p.lastSampleX) / dt;
    const vy = (e.clientY - p.lastSampleY) / dt;
    p.vx = p.vx * 0.4 + vx * 0.6;
    p.vy = p.vy * 0.4 + vy * 0.6;
    p.lastSampleX = e.clientX;
    p.lastSampleY = e.clientY;
    p.lastSampleTime = now;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    p.x = Math.max(MASCOT_HALF_W, Math.min(vw - MASCOT_HALF_W, e.clientX + p.dragOffsetX));
    p.y = Math.max(54, Math.min(vh - 64, e.clientY + p.dragOffsetY));

    // Inclinação de pêndulo ao segurar
    p.tiltDeg = Math.max(-28, Math.min(28, -p.vx * 0.025));
    if (Math.abs(p.vx) > 65) {
      p.facing = p.vx >= 0 ? 1 : -1;
    }
    bridge.lastInteractionAt = now;
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = physRef.current;
    if (!p.isDragging || p.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const now = performance.now();
    p.isDragging = false;
    p.pointerId = null;

    if (!p.dragMoved) {
      // Toque / cutucada no PiuKê!
      p.tapTimestamps = p.tapTimestamps.filter((ts) => now - ts < 950);
      p.tapTimestamps.push(now);

      if (p.tapTimestamps.length >= 3) {
        // 3 toques rápidos: SOLO MUSICAL COM HOLOFOTE DOURADO TRAVADO!
        p.tapTimestamps = [];
        p.soloUntil = now + 4200;
        setSoloActive(true);
        p.vy = -560;
        p.vx = (Math.random() - 0.5) * 160;
        p.spinVel = 760 * p.facing;
        p.squashX = 0.84;
        p.squashY = 1.22;
        bridge.emitBurst({ x: p.x, y: p.y, kind: 'solo' });
        audio.playPartyChord();
        audio.playMascotChirp(1.22);
        triggerTactileFeedback('medium');
        showBubble('Solo do PiuKê! ♫', 3600);
      } else {
        // Pulo feliz com giro leve + explosão de notas
        p.vy = -440;
        p.vx = (Math.random() - 0.5) * 120;
        p.spinVel = 420 * p.facing;
        p.squashX = 0.86;
        p.squashY = 1.18;
        bridge.emitBurst({ x: p.x, y: p.y, kind: 'mascot' });
        audio.playMascotChirp(1 + p.tapTimestamps.length * 0.08);
        triggerTactileFeedback('medium');
        showBubble(
          p.tapTimestamps.length === 2 ? 'Mais um toque pro solo!' : 'Vamos cantar!',
          1800
        );
      }
    } else {
      // Arremesso com física real (velocidade controlada)
      p.vx = Math.max(-980, Math.min(980, p.vx * 0.85));
      p.vy = Math.max(-950, Math.min(780, p.vy * 0.85));
      audio.playMascotChirp(0.95);
    }
  };

  // Usa o PNG oficial RGBA transparente recortado acima da palavra "PiuKê" (0..76%) = zero caixa branca e zero texto flutuando!
  const spriteSrc = customMedia?.logo || MASCOT_TRANSPARENT_PNG;
  const shouldCropWordmark = !customMedia?.logo;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden select-none">
      {/* Sombra de contato dinâmica sobre a borda superior da caixa de login */}
      <div
        ref={shadowRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 -ml-10 -mt-2 w-20 h-4 rounded-full bg-black/80 blur-md will-change-transform"
        style={{ opacity: 0.4 }}
      />

      {/* Mascote PiuKê interativo (touch-action: none e pointer-events-auto APENAS aqui) */}
      <div
        ref={mascotWrapRef}
        role="button"
        tabIndex={0}
        aria-label="Mascote PiuKê. Toque para fazê-lo pular e cantar, dê 3 toques para o solo ou arraste e arremesse pelo palco."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const p = physRef.current;
            p.vy = -440;
            p.spinVel = 420;
            bridge.emitBurst({ x: p.x, y: p.y, kind: 'mascot' });
            audio.playMascotChirp();
            showBubble('Vamos cantar!', 1800);
          }
        }}
        style={{ touchAction: 'none' }}
        className="pointer-events-auto fixed top-0 left-0 -ml-[52px] -mt-[52px] w-[104px] h-[104px] flex items-center justify-center cursor-grab active:cursor-grabbing will-change-transform focus:outline-none"
      >
        {/* Balão de fala discreto acima do PiuKê */}
        {bubbleText && (
          <div className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1 rounded-2xl bg-[#090F22]/90 backdrop-blur-md border border-[#FFE600]/65 text-[11px] font-extrabold text-[#FFE600] shadow-[0_6px_22px_rgba(0,0,0,0.6)] sheet-enter">
            {bubbleText}
          </div>
        )}

        {/* Aura luminosa atrás do PiuKê */}
        <div
          ref={auraRef}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-1 rounded-full blur-xl transition-colors duration-300 ${
            soloActive ? 'bg-[#FFE600]/65' : 'bg-[#00D4FF]/35'
          }`}
        />

        {/* Corpo animado com física procedural (respiração, squash & stretch, inclinação, giro) */}
        <div
          ref={mascotBodyRef}
          className="relative w-[108px] h-[108px] flex items-center justify-center will-change-transform"
        >
          <div
            className={
              shouldCropWordmark
                ? 'relative w-[108px] h-[83px] overflow-hidden flex items-start justify-center'
                : 'relative w-[96px] h-[96px] flex items-center justify-center'
            }
          >
            <img
              src={spriteSrc}
              alt="Mascote PiuKê"
              draggable={false}
              style={shouldCropWordmark ? { clipPath: 'inset(0 0 23.5% 0)' } : undefined}
              className={
                shouldCropWordmark
                  ? 'w-[108px] h-[108px] max-w-none object-contain select-none pointer-events-none drop-shadow-[0_10px_20px_rgba(0,0,0,0.75)]'
                  : 'w-full h-full object-contain select-none pointer-events-none drop-shadow-[0_10px_20px_rgba(0,0,0,0.75)]'
              }
              onError={(e) => {
                const target = e.currentTarget;
                if (target.dataset.fallbackApplied) return;
                target.dataset.fallbackApplied = '1';
                target.src = APP_CONFIG.LOGO_PATH;
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
