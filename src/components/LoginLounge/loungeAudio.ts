// Motor leve de áudio sintetizado (Web Audio API) exclusivo da tela de login.
// Seguro: fecha o AudioContext completamente no unmount para zero conflito com o microfone / motor YIN.

const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

export class LoungeAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private disposed = false;
  private lastSwipeNoteAt = 0;

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed || this.muted) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        this.ctx = new AudioCtor();
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Nota curta de harpa/synth ao deslizar o dedo pelo palco */
  public playSwipeNote(normalizedY: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastSwipeNoteAt < 75) return;
    this.lastSwipeNoteAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const idx = Math.max(
      0,
      Math.min(PENTATONIC_HZ.length - 1, Math.floor((1 - normalizedY) * PENTATONIC_HZ.length))
    );
    const freq = PENTATONIC_HZ[idx];
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.004, now + 0.16);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  /** Pulso grave suave + brilho cristalino ao tocar no fundo */
  public playTapPulse(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Sub-pulso quente
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118, now);
    subOsc.frequency.exponentialRampToValueAtTime(48, now + 0.19);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    subOsc.connect(subGain);
    subGain.connect(ctx.destination);
    subOsc.start(now);
    subOsc.stop(now + 0.24);

    // Harmônico cristalino
    const bellOsc = ctx.createOscillator();
    const bellGain = ctx.createGain();
    bellOsc.type = 'sine';
    bellOsc.frequency.setValueAtTime(783.99, now);
    bellGain.gain.setValueAtTime(0.0001, now);
    bellGain.gain.linearRampToValueAtTime(0.025, now + 0.008);
    bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    bellOsc.connect(bellGain);
    bellGain.connect(ctx.destination);
    bellOsc.start(now);
    bellOsc.stop(now + 0.2);
  }

  /** Pio melódico alegre ao tocar/cutucar no PiuKê */
  public playMascotChirp(pitchScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720 * pitchScale, now);
    osc.frequency.exponentialRampToValueAtTime(1240 * pitchScale, now + 0.075);
    osc.frequency.exponentialRampToValueAtTime(980 * pitchScale, now + 0.15);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /** Impacto elástico suave ao quicar no topo do card de login */
  public playBounceThud(intensity = 0.6): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1, intensity));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160 + clamped * 45, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.1);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.07 * clamped, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /** Acorde brilhante para o Modo Festa (toque duplo) ou Solo do PiuKê (3 toques) */
  public playPartyChord(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];

    notes.forEach((freq, i) => {
      const start = now + i * 0.032;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.045, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
  }

  /** CRÍTICO: libera o AudioContext ao sair da tela de login para zero conflito com microfone/YIN */
  public dispose(): void {
    this.disposed = true;
    if (this.ctx) {
      const toClose = this.ctx;
      this.ctx = null;
      if (toClose.state !== 'closed') {
        toClose.close().catch(() => {});
      }
    }
  }
}
