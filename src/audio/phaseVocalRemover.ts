/**
 * MÓDULO 3 — Cancelamento de Fase com Preservação de Graves (< 135 Hz)
 * "Modo Turbo Sem Voz (Instantâneo)" em Web Audio API para qualquer <audio>/<video>
 * de stream direto (nuvem R2/HTTP) ou arquivo local.
 */
export const YOUTUBE_PHASE_BLOCKED_TOOLTIP =
  'Disponível para áudio em nuvem ou arquivo local; no YouTube use versões Karaokê ou o botão Gerar Instrumental IA';

export function isPhaseRemovalSupported(sourceType: 'demo' | 'file' | 'youtube' | 'cloud'): {
  supported: boolean;
  tooltip?: string;
} {
  if (sourceType === 'youtube') {
    return {
      supported: false,
      tooltip: YOUTUBE_PHASE_BLOCKED_TOOLTIP,
    };
  }
  return { supported: true };
}

export class PhaseVocalRemover {
  private ctx: AudioContext;
  private source: MediaElementAudioSourceNode;
  private dryGain: GainNode;
  private wetGain: GainNode;
  private bassLowpass: BiquadFilterNode;
  private midHighHighpass: BiquadFilterNode;
  private splitter: ChannelSplitterNode;
  private leftGain: GainNode;
  private rightInvertGain: GainNode;
  private cancelSum: GainNode;
  private outputNode: AudioNode;

  constructor(
    mediaElement: HTMLMediaElement,
    existingCtx?: AudioContext,
    destinationNode?: AudioNode
  ) {
    this.ctx = existingCtx ?? new AudioContext();
    this.outputNode = destinationNode ?? this.ctx.destination;
    this.source = this.ctx.createMediaElementSource(mediaElement);
    this.dryGain = this.ctx.createGain();
    this.wetGain = this.ctx.createGain();

    // Preserva graves abaixo de 135 Hz (baixo e bumbo)
    this.bassLowpass = this.ctx.createBiquadFilter();
    this.bassLowpass.type = 'lowpass';
    this.bassLowpass.frequency.value = 135;

    // Isola médios/agudos acima de 135 Hz para cancelamento de fase (L - R)
    this.midHighHighpass = this.ctx.createBiquadFilter();
    this.midHighHighpass.type = 'highpass';
    this.midHighHighpass.frequency.value = 135;

    this.splitter = this.ctx.createChannelSplitter(2);
    this.leftGain = this.ctx.createGain();
    this.leftGain.gain.value = 1;
    this.rightInvertGain = this.ctx.createGain();
    this.rightInvertGain.gain.value = -1;
    this.cancelSum = this.ctx.createGain();
    this.cancelSum.gain.value = 0.85;

    // Rota original (Dry)
    this.source.connect(this.dryGain);
    this.dryGain.connect(this.outputNode);

    // Rota sem voz (Wet = Graves + (L - R) médios/agudos)
    this.source.connect(this.bassLowpass);
    this.bassLowpass.connect(this.wetGain);

    this.source.connect(this.midHighHighpass);
    this.midHighHighpass.connect(this.splitter);
    this.splitter.connect(this.leftGain, 0);
    this.splitter.connect(this.rightInvertGain, 1);
    this.leftGain.connect(this.cancelSum);
    this.rightInvertGain.connect(this.cancelSum);
    this.cancelSum.connect(this.wetGain);
    this.wetGain.connect(this.outputNode);

    // Inicia desligado (100% original)
    this.setStrength(0);
  }

  public async resume() {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /** strength: 0 (original) até 1 (remoção máxima de voz central) */
  public setStrength(strength: number) {
    const clamped = Math.max(0, Math.min(1, strength));
    const now = this.ctx.currentTime;
    this.dryGain.gain.setTargetAtTime(1 - clamped, now, 0.03);
    this.wetGain.gain.setTargetAtTime(clamped, now, 0.03);
  }

  public destroy() {
    const nodes: AudioNode[] = [
      this.dryGain,
      this.wetGain,
      this.bassLowpass,
      this.midHighHighpass,
      this.splitter,
      this.leftGain,
      this.rightInvertGain,
      this.cancelSum,
      this.source,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // já desconectado
      }
    }
  }
}
