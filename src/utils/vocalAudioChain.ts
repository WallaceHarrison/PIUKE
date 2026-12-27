export interface VocalChainControls {
  analyserDryForYin: AnalyserNode;
  setMonitorEnabled: (enabled: boolean) => void;
  setMicVolume: (volume01: number) => void; // 0.0 a 1.4
  setEchoAmount: (amount01: number) => void; // 0.0 a 0.35 (limitado p/ evitar apito)
  setGateThreshold: (rmsThreshold: number) => void; // 0.01 a 0.08 (0.018 padrão, 0.032 Modo TV/Festa)
  updateGateAndGetRms: (timeDomainBuffer: Float32Array<ArrayBuffer>) => number;
  getLatencyWarning: () => Promise<string | null>;
  destroy: () => void;
}

/**
 * Cria dois caminhos isolados para o microfone:
 * 1) Ramo SECO -> vai exclusivamente para o motor de nota YIN (sem eco/reverb, nunca conecta na saída).
 * 2) Ramo MONITOR -> passa por High-Pass 115Hz, EQ vocal suave, Noise Gate real, Limiter de teto e Eco seguro.
 */
export async function createDualVocalChain(
  audioCtx: AudioContext,
  initialMonitorEnabled = false
): Promise<VocalChainControls> {
  // autoGainControl = false evita puxar microfonia nas pausas quando o monitor está ativo;
  // fallback para { audio: true } garante funcionamento em celulares e tablets Android antigos.
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: !initialMonitorEnabled,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
  } catch (err) {
    const errName = (err as { name?: string })?.name;
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      throw err;
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }

  const micSource = audioCtx.createMediaStreamSource(stream);

  // === RAMO A: SECO PARA O MOTOR YIN (NÃO CONECTA NA SAÍDA) ===
  const yinHighpass = audioCtx.createBiquadFilter();
  yinHighpass.type = 'highpass';
  yinHighpass.frequency.value = 90;
  yinHighpass.Q.value = 0.7;

  const analyserDryForYin = audioCtx.createAnalyser();
  analyserDryForYin.fftSize = 2048;
  analyserDryForYin.smoothingTimeConstant = 0.1;

  micSource.connect(yinHighpass);
  yinHighpass.connect(analyserDryForYin);

  // === RAMO B: RETORNO AO VIVO PARA CAIXA / TV ===
  const monitorHighpass = audioCtx.createBiquadFilter();
  monitorHighpass.type = 'highpass';
  monitorHighpass.frequency.value = 115; // Corta graves que disparam microfonia
  monitorHighpass.Q.value = 0.7;

  const vocalPresenceEq = audioCtx.createBiquadFilter();
  vocalPresenceEq.type = 'peaking';
  vocalPresenceEq.frequency.value = 2600;
  vocalPresenceEq.Q.value = 1.2;
  vocalPresenceEq.gain.value = 2.0; // Clareza na voz sem empurrar agudo de apito

  // Noise Gate real: fecha o microfone quando o cantor está em silêncio
  const noiseGateGain = audioCtx.createGain();
  noiseGateGain.gain.value = 0.0;

  // Limiter apenas de segurança de teto (ratio alto, threshold perto de 0 dB, sem boost)
  const safetyLimiter = audioCtx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -3;
  safetyLimiter.knee.value = 0;
  safetyLimiter.ratio.value = 14;
  safetyLimiter.attack.value = 0.002;
  safetyLimiter.release.value = 0.08;

  // Eco estilo karaokê (slapback suave com filtro passa-baixa para não embolar)
  const delayNode = audioCtx.createDelay(0.5);
  delayNode.delayTime.value = 0.145;

  const delayFeedback = audioCtx.createGain();
  delayFeedback.gain.value = 0.18;

  const delayToneFilter = audioCtx.createBiquadFilter();
  delayToneFilter.type = 'lowpass';
  delayToneFilter.frequency.value = 3000;

  const echoWetGain = audioCtx.createGain();
  echoWetGain.gain.value = 0.15;

  const dryMonitorGain = audioCtx.createGain();
  dryMonitorGain.gain.value = 0.9;

  const masterMonitorGain = audioCtx.createGain();
  masterMonitorGain.gain.value = initialMonitorEnabled ? 0.85 : 0.0;

  // Ligações do Ramo B
  micSource.connect(monitorHighpass);
  monitorHighpass.connect(vocalPresenceEq);
  vocalPresenceEq.connect(noiseGateGain);
  noiseGateGain.connect(safetyLimiter);

  // Sinal direto limpo
  safetyLimiter.connect(dryMonitorGain);
  dryMonitorGain.connect(masterMonitorGain);

  // Malha de eco suave (feedback filtrado em 3 kHz)
  safetyLimiter.connect(delayNode);
  delayNode.connect(delayToneFilter);
  delayToneFilter.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayToneFilter.connect(echoWetGain);
  echoWetGain.connect(masterMonitorGain);

  masterMonitorGain.connect(audioCtx.destination);

  let monitorEnabled = initialMonitorEnabled;
  let userVolume = 0.85;
  let gateThreshold = 0.018;

  function applyMasterGain() {
    const target = monitorEnabled ? userVolume : 0.0;
    masterMonitorGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.02);
  }

  return {
    analyserDryForYin,
    setMonitorEnabled(enabled: boolean) {
      monitorEnabled = enabled;
      applyMasterGain();
    },
    setMicVolume(volume01: number) {
      userVolume = Math.max(0, Math.min(1.4, volume01));
      applyMasterGain();
    },
    setEchoAmount(amount01: number) {
      const safeEcho = Math.max(0, Math.min(0.35, amount01));
      echoWetGain.gain.setTargetAtTime(safeEcho, audioCtx.currentTime, 0.02);
    },
    setGateThreshold(threshold: number) {
      gateThreshold = Math.max(0.01, Math.min(0.08, threshold));
    },
    /**
     * Deve ser chamado no loop de áudio/animação:
     * abre o Noise Gate só quando há voz real, reduzindo vazamento e microfonia nas pausas.
     */
    updateGateAndGetRms(buffer: Float32Array<ArrayBuffer>): number {
      analyserDryForYin.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);

      const gateOpen = rms > gateThreshold ? 1.0 : 0.0;
      const smoothing = gateOpen > 0.5 ? 0.01 : 0.09; // Abre rápido, fecha suave
      noiseGateGain.gain.setTargetAtTime(gateOpen, audioCtx.currentTime, smoothing);
      return rms;
    },
    /**
     * Detecta risco real de atraso (Bluetooth ou espelhamento sem fio) para avisar o usuário.
     */
    async getLatencyWarning(): Promise<string | null> {
      const extCtx = audioCtx as AudioContext & { outputLatency?: number };
      const outputLatencyMs = (extCtx.outputLatency || 0) * 1000;
      const baseLatencyMs = (audioCtx.baseLatency || 0) * 1000;
      if (outputLatencyMs + baseLatencyMs > 90) {
        return 'Atraso alto detectado na saída de áudio. Para cantar sem eco atrasado, use cabo P2/HDMI ou desligue "Voz no som".';
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const btOutput = devices.find(
          (d) =>
            d.kind === 'audiooutput' &&
            /bluetooth|airpods|buds|jbl|headset|cast|tv/i.test(d.label)
        );
        if (btOutput) {
          return 'Saída Bluetooth/TV sem fio detectada: pode haver atraso físico na própria voz. Para festa sem atraso, prefira cabo P2/HDMI, microfone UHF direto na caixa ou desligue "Voz no som".';
        }
      } catch {
        // navegador não expôs rótulos de saída
      }
      return null;
    },
    destroy() {
      stream.getTracks().forEach((t) => t.stop());
      const nodes: AudioNode[] = [
        micSource,
        yinHighpass,
        analyserDryForYin,
        monitorHighpass,
        vocalPresenceEq,
        noiseGateGain,
        safetyLimiter,
        delayNode,
        delayFeedback,
        delayToneFilter,
        echoWetGain,
        dryMonitorGain,
        masterMonitorGain,
      ];
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // já desconectado
        }
      }
    },
  };
}
