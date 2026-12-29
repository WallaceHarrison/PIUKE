import { memo, useEffect, useRef } from 'react';
import {
  Difficulty,
  DIFFICULTY_TOLERANCE_SEMITONES,
} from '../config/piukeConfig';
import {
  midiToNoteName,
  octaveInvariantSemitoneDistance,
  PitchFrame,
} from '../utils/yinPitch';

interface MelodyCanvasProps {
  referenceTrack: PitchFrame[];
  singerSamplesRef: React.MutableRefObject<PitchFrame[]>;
  currentTimeRef: React.MutableRefObject<number>;
  currentSingerMidi: number | null;
  difficulty: Difficulty;
  offsetMs: number;
  isPlaying: boolean;
  mode?: 'reference' | 'youtube';
  compact?: boolean;
  goldenNoteActive?: boolean;
  goldenBonusPoints?: number;
}

/**
 * Canvas animado de 60fps com barras horizontais estilo Videokê iFun.
 * Exibe os blocos de gabarito da voz isolada (ou pista cromática no modo YouTube),
 * o rastro da voz do cantor em tempo real via YIN e o brilho dourado de Notas de Ouro (+2x bônus).
 */
export const MelodyCanvas = memo(function MelodyCanvas({
  referenceTrack,
  singerSamplesRef,
  currentTimeRef,
  currentSingerMidi,
  difficulty,
  offsetMs,
  isPlaying,
  mode = 'reference',
  compact = false,
  goldenNoteActive = false,
  goldenBonusPoints = 0,
}: MelodyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const goldenActiveRef = useRef(goldenNoteActive);
  goldenActiveRef.current = goldenNoteActive;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tolerance = DIFFICULTY_TOLERANCE_SEMITONES[difficulty];
    const ytTol = difficulty === 'easy' ? 0.42 : difficulty === 'medium' ? 0.3 : 0.2;
    const windowSec = 6.5; // janela horizontal visível em segundos
    const playheadRatio = 0.28; // linha "agora" a 28% da esquerda

    // Mapeia qualquer nota MIDI para a faixa vertical de 12 semitons (0..11) respeitando proximidade
    const mapPitchClassToY = (midi: number, height: number): number => {
      const padTop = compact ? 22 : 26;
      const padBottom = compact ? 14 : 22;
      const usableH = Math.max(40, height - padTop - padBottom);
      const pc = ((midi % 12) + 12) % 12;
      // Nota mais aguda no topo
      return padTop + usableH * (1 - pc / 11);
    };

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(280, Math.floor(rect.width));
      const height = Math.max(compact ? 112 : 170, Math.floor(rect.height));

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const isGolden = goldenActiveRef.current;

      // Fundo escuro de alto contraste (com brilho dourado suave durante Nota de Ouro)
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, width, height);
      if (isGolden) {
        const pulse = 0.14 + 0.08 * Math.sin(performance.now() / 140);
        const grad = ctx.createLinearGradient(0, 0, width, 0);
        grad.addColorStop(0, `rgba(255, 230, 0, ${pulse})`);
        grad.addColorStop(0.35, `rgba(245, 158, 11, ${pulse * 1.4})`);
        grad.addColorStop(1, `rgba(255, 230, 0, ${pulse * 0.6})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      const nowSec = currentTimeRef.current;
      const playheadX = width * playheadRatio;
      const pxPerSec = width / windowSec;
      const startTime = nowSec - windowSec * playheadRatio;
      const endTime = nowSec + windowSec * (1 - playheadRatio);

      // Linhas de grade sutis de semitom
      ctx.strokeStyle = isGolden
        ? 'rgba(255, 230, 0, 0.18)'
        : 'rgba(226, 232, 240, 0.08)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const y = (compact ? 22 : 26) + ((height - (compact ? 36 : 48)) * i) / 5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Barras de melodia do gabarito (iFun style) no modo faixa local/demo
      if (mode === 'reference') {
        const barHeight = 13;
        for (let i = 0; i < referenceTrack.length; i++) {
          const frame = referenceTrack[i];
          if (frame.timeSec < startTime - 0.1) continue;
          if (frame.timeSec > endTime + 0.1) break;
          if (frame.midiNote === null) continue;

          const x = playheadX + (frame.timeSec - nowSec) * pxPerSec;
          const nextFrame = referenceTrack[i + 1];
          const segDur = nextFrame ? Math.min(0.08, nextFrame.timeSec - frame.timeSec) : 0.05;
          const segW = Math.max(4, segDur * pxPerSec + 1.5);
          const y = mapPitchClassToY(frame.midiNote, height);

          const isPast = frame.timeSec <= nowSec;
          ctx.fillStyle = isGolden
            ? 'rgba(255, 230, 0, 0.45)'
            : isPast
              ? 'rgba(0, 212, 255, 0.34)'
              : 'rgba(255, 230, 0, 0.28)';
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y - barHeight / 2, segW, barHeight, 4);
          } else {
            ctx.rect(x, y - barHeight / 2, segW, barHeight);
          }
          ctx.fill();

          // Linha central nítida da melodia guia
          ctx.fillStyle = isGolden ? '#FFE600' : isPast ? '#00D4FF' : '#FFE600';
          ctx.fillRect(x, y - 2, segW, 4);
        }
      }

      // Rastro vocal do cantor em tempo real
      const samples = singerSamplesRef.current;
      const offsetSec = offsetMs / 1000;
      let activeHit = false;

      for (let i = Math.max(0, samples.length - 180); i < samples.length; i++) {
        const s = samples[i];
        const alignedTime = s.timeSec - offsetSec;
        if (alignedTime < startTime - 0.1 || alignedTime > nowSec + 0.08) continue;
        if (s.midiNote === null) continue;

        const x = playheadX + (alignedTime - nowSec) * pxPerSec;
        const y = mapPitchClassToY(s.midiNote, height);

        let color = isGolden ? '#FFE600' : '#00D4FF';
        if (mode === 'youtube') {
          const centErr = Math.abs(s.midiNote - Math.round(s.midiNote));
          if (centErr <= ytTol) {
            color = '#FFE600';
            if (Math.abs(alignedTime - nowSec) < 0.14) activeHit = true;
          } else if (centErr > ytTol * 1.45) {
            color = '#FF4B4B';
          }
        } else {
          // Compara com o quadro mais próximo do gabarito para colorir acerto
          let nearestRef: PitchFrame | null = null;
          let minDt = 0.08;
          for (let j = 0; j < referenceTrack.length; j++) {
            const rf = referenceTrack[j];
            const dt = Math.abs(rf.timeSec - alignedTime);
            if (dt < minDt) {
              minDt = dt;
              nearestRef = rf;
            }
            if (rf.timeSec > alignedTime + 0.08) break;
          }

          if (nearestRef && nearestRef.midiNote !== null) {
            const dist = octaveInvariantSemitoneDistance(nearestRef.midiNote, s.midiNote);
            if (dist <= tolerance) {
              color = '#FFE600';
              if (Math.abs(alignedTime - nowSec) < 0.12) activeHit = true;
            } else if (dist > tolerance * 1.8) {
              color = '#FF4B4B';
            }
          }
        }

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, isGolden ? 5.2 : 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Linha vertical do cursor ("agora")
      ctx.strokeStyle = isGolden || activeHit ? '#FFE600' : 'rgba(241, 245, 249, 0.55)';
      ctx.lineWidth = isGolden ? 3 : activeHit ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(playheadX, 10);
      ctx.lineTo(playheadX, height - 10);
      ctx.stroke();

      // Indicador pulsante na posição atual da voz do cantor
      if (currentSingerMidi !== null) {
        const curY = mapPitchClassToY(currentSingerMidi, height);
        ctx.fillStyle = isGolden
          ? 'rgba(255, 230, 0, 0.45)'
          : activeHit
            ? 'rgba(255, 230, 0, 0.28)'
            : 'rgba(0, 212, 255, 0.28)';
        ctx.beginPath();
        ctx.arc(playheadX, curY, isGolden ? 18 : 13, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isGolden || activeHit ? '#FFE600' : '#00D4FF';
        ctx.beginPath();
        ctx.arc(playheadX, curY, isGolden ? 7.5 : 6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Legenda sutil no canto superior esquerdo
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      const noteText =
        currentSingerMidi !== null
          ? `Sua voz: ${midiToNoteName(currentSingerMidi)}`
          : mode === 'youtube'
            ? 'Afinador YIN ao vivo · cante no mic'
            : 'Cante no microfone';
      ctx.fillText(noteText, 12, 16);

      if (isGolden) {
        ctx.fillStyle = '#FFE600';
        ctx.fillText('★ NOTA DE OURO · 2X', Math.max(12, width - 146), 16);
      } else if (activeHit) {
        ctx.fillStyle = '#FFE600';
        ctx.fillText('NA MOSCA!', width - 78, 16);
      }

      ctx.restore();
      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [referenceTrack, singerSamplesRef, currentTimeRef, currentSingerMidi, difficulty, offsetMs, isPlaying, mode, compact]);

  return (
    <div
      className={`w-full rounded-3xl overflow-hidden border-2 border-b-4 bg-[#0F172A] transition-all duration-300 ${
        goldenNoteActive
          ? 'border-[#FFE600] shadow-[0_0_22px_rgba(255,230,0,0.45)]'
          : 'border-[#0F172A] shadow-sm'
      }`}
    >
      <canvas
        ref={canvasRef}
        className={`w-full block ${
          compact
            ? 'h-[104px] [@media(orientation:landscape)_and_(max-height:500px)]:h-[88px] md:h-[126px]'
            : 'h-[148px] [@media(orientation:landscape)_and_(max-height:500px)]:h-[118px] md:h-[188px]'
        }`}
        aria-label="Barras de melodia estilo iFun em tempo real"
      />
      {goldenBonusPoints > 0 && (
        <div className="bg-[#1E293B] border-t border-[#FFE600]/30 px-3 py-1 flex items-center justify-between text-[10px] font-mono font-extrabold">
          <span className="text-[#FFE600]">
            {goldenNoteActive ? '★ BÔNUS DE OURO ATIVO (2X)' : '★ Notas de Ouro acumuladas'}
          </span>
          <span className="text-[#FFE600] tabular-nums">+{goldenBonusPoints} pts</span>
        </div>
      )}
    </div>
  );
});
