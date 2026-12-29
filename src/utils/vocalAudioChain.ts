export interface VocalChainControls {
  analyserDryForYin: AnalyserNode;
  usingAudioWorklet: boolean;
  setMonitorEnabled: (enabled: boolean) => void;
  setTvStreamEnabled: (enabled: boolean) => void;
  getProcessedTvStream: () => MediaStream | null;
  getTvExternalInputNode: () => GainNode | null;
  setMicVolume: (volume01: number) => void; // 0.0 a 1.4
  setEchoAmount: (amount01: number) => void; // 0.0 a 0.40 (reverb de sala + eco sutil)
  setGateThreshold: (rmsThreshold: number) => void; // 0.01 a 0.08 (0.015 padrão, 0.030 Modo TV/Festa)
  updateGateAndGetRms: (timeDomainBuffer: Float32Array<ArrayBuffer>) => number;
  getLatencyWarning: () => Promise<string | null>;
  destroy: () => void;
}

export interface VocalChainOptions {
  initialMonitorEnabled?: boolean;
  /** Filtro extra do navegador para ambientes muito barulhentos (padrão false para não abafar notas cantadas) */
  noisyRoomSuppression?: boolean;
}

const PITCH_WORKLET_NAME = 'piuke-pitch-capture';
const PITCH_WORKLET_CODE = `
class PiukePitchCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(512);
    this._pos = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const ch = input[0];
      for (let i = 0; i < ch.length; i++) {
        this._buf[this._pos++] = ch[i];
        if (this._pos >= this._buf.length) {
          this.port.postMessage(this._buf.slice(0));
          this._pos = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('${PITCH_WORKLET_NAME}', PiukePitchCaptureProcessor);
`;

const registeredWorkletContexts = new WeakSet<AudioContext>();

async function attachPitchWorkletIfSupported(
  audioCtx: AudioContext,
  sourceNode: AudioNode,
  ringBuffer: Float32Array
): Promise<AudioWorkletNode | null> {
  if (typeof AudioWorkletNode === 'undefined' || !audioCtx.audioWorklet) {
    return null;
  }
  try {
    if (!registeredWorkletContexts.has(audioCtx)) {
      const blob = new Blob([PITCH_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await audioCtx.audioWorklet.addModule(url);
        registeredWorkletContexts.add(audioCtx);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const workletNode = new AudioWorkletNode(audioCtx, PITCH_WORKLET_NAME);
    workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
      const chunk = event.data;
      if (!(chunk instanceof Float32Array) || chunk.length === 0) return;
      if (chunk.length >= ringBuffer.length) {
        ringBuffer.set(chunk.subarray(chunk.length - ringBuffer.length));
      } else {
        ringBuffer.copyWithin(0, chunk.length);
        ringBuffer.set(chunk, ringBuffer.length - chunk.length);
      }
    };
    sourceNode.connect(workletNode);
    return workletNode;
  } catch {
    // Fallback seguro para AnalyserNode caso WebView Android restrinja AudioWorklet/Blob
    return null;
  }
}

/**
 * Gera em memória uma Impulse Response estéreo (~1.1s) de sala de karaokê profissional
 * com reflexões iniciais suaves e cauda difusa filtrada em 4.2 kHz (sem aspereza metálica).
 */
function buildKaraokeReverbIR(audioCtx: AudioContext, durationSec = 1.1): AudioBuffer {
  const sr = audioCtx.sampleRate;
  const length = Math.max(1, Math.floor(sr * durationSec));
  const buffer = audioCtx.createBuffer(2, length, sr);

  // Coeficiente de filtro passa-baixa de 1 polo em ~4.2 kHz para cauda quente
  const cutoffHz = 4200;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sr;
  const alpha = dt / (rc + dt);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let lpState = 0;

    // Pré-delay sutil (~14ms) para manter a dicção da voz na frente do instrumental
    const preDelaySamples = Math.floor(sr * 0.014);
    for (let i = preDelaySamples; i < length; i++) {
      const t = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      // Envelope de decaimento exponencial natural de sala média/palco
      const decay = Math.pow(1 - t, 2.75);
      const white = Math.random() * 2 - 1;
      lpState = lpState + alpha * (white - lpState);
      out[i] = lpState * decay * 0.72;
    }

    // Reflexões iniciais discretas (16ms, 28ms, 41ms) ligeiramente distintas entre L e R para largura estéreo
    const earlyMs = ch === 0 ? [16, 29, 43] : [19, 33, 47];
    const earlyGains = [0.24, 0.16, 0.11];
    for (let k = 0; k < earlyMs.length; k++) {
      const idx = Math.floor((earlyMs[k] / 1000) * sr);
      if (idx < length) {
        out[idx] += earlyGains[k];
      }
    }
  }

  return buffer;
}

/**
 * Cria dois caminhos isolados para o microfone:
 * 1) Ramo A (SECO) -> AudioWorklet de baixa latência (com fallback seguro para AnalyserNode) p/ motor YIN.
 * 2) Ramo B (MESA DE KARAOKÊ) ->
 *    High-Pass 85 Hz -> EQ Vocal Quente (+2 dB @ 220 Hz, +2.5 dB @ 3.2 kHz) ->
 *    Compressor de Nivelamento (-22 dB, 3.5:1 + makeup 1.35x) ->
 *    Expander Suave (piso 0.12, hold 220 ms) ->
 *    Dry + Reverb de Sala (~1.1s @ 4.2 kHz) + Eco Sutil ->
 *    Limiter Final de Segurança (-2 dB, 12:1) -> Saída.
 */
export async function createDualVocalChain(
  audioCtx: AudioContext,
  initialMonitorEnabledOrOptions: boolean | VocalChainOptions = false
): Promise<VocalChainControls> {
  const options: VocalChainOptions =
    typeof initialMonitorEnabledOrOptions === 'boolean'
      ? { initialMonitorEnabled: initialMonitorEnabledOrOptions, noisyRoomSuppression: false }
      : initialMonitorEnabledOrOptions;

  const initialMonitorEnabled = Boolean(options.initialMonitorEnabled);
  const noisyRoomSuppression = Boolean(options.noisyRoomSuppression);

  // Baixa latência para canto e afinador YIN: desliga DSP de chamada por padrão
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: noisyRoomSuppression,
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

  // === RAMO A: SECO PARA O MOTOR YIN (AudioWorklet + fallback AnalyserNode) ===
  const yinHighpass = audioCtx.createBiquadFilter();
  yinHighpass.type = 'highpass';
  yinHighpass.frequency.value = 85;
  yinHighpass.Q.value = 0.7;

  const analyserDryForYin = audioCtx.createAnalyser();
  analyserDryForYin.fftSize = 2048;
  analyserDryForYin.smoothingTimeConstant = 0.1;

  micSource.connect(yinHighpass);
  yinHighpass.connect(analyserDryForYin);

  const workletRingBuffer = new Float32Array(analyserDryForYin.fftSize);
  const pitchWorkletNode = await attachPitchWorkletIfSupported(
    audioCtx,
    yinHighpass,
    workletRingBuffer
  );
  const usingAudioWorklet = Boolean(pitchWorkletNode);

  // === RAMO B: CADEIA NATURAL DE MESA DE KARAOKÊ ===
  // 1. High-Pass suave em 85 Hz (remove sopro/sub-grave sem tirar o corpo natural da voz)
  const monitorHighpass = audioCtx.createBiquadFilter();
  monitorHighpass.type = 'highpass';
  monitorHighpass.frequency.value = 85;
  monitorHighpass.Q.value = 0.7;

  // 2. EQ Vocal quente: corpo em 220 Hz (+2 dB) + clareza/presença em 3200 Hz (+2.5 dB)
  const vocalBodyEq = audioCtx.createBiquadFilter();
  vocalBodyEq.type = 'peaking';
  vocalBodyEq.frequency.value = 220;
  vocalBodyEq.Q.value = 1.0;
  vocalBodyEq.gain.value = 2.0;

  const vocalPresenceEq = audioCtx.createBiquadFilter();
  vocalPresenceEq.type = 'peaking';
  vocalPresenceEq.frequency.value = 3200;
  vocalPresenceEq.Q.value = 1.2;
  vocalPresenceEq.gain.value = 2.5;

  // 3. Compressor vocal de nivelamento (-22 dB, ratio 3.5:1) + makeupGain (1.35)
  const levelingCompressor = audioCtx.createDynamicsCompressor();
  levelingCompressor.threshold.value = -22;
  levelingCompressor.knee.value = 12;
  levelingCompressor.ratio.value = 3.5;
  levelingCompressor.attack.value = 0.01;
  levelingCompressor.release.value = 0.18;

  const makeupGain = audioCtx.createGain();
  makeupGain.gain.value = 1.35;

  // 4. Expander suave (piso 0.12 + hold 220 ms — nunca corta finais de palavras nem soa seco)
  const EXPANDER_FLOOR = 0.12;
  const EXPANDER_HOLD_MS = 220;
  const expanderGain = audioCtx.createGain();
  expanderGain.gain.value = EXPANDER_FLOOR;

  // 5. Reverb de sala de karaokê (ConvolverNode com IR estéreo ~1.1s filtrada em 4.2 kHz)
  const reverbConvolver = audioCtx.createConvolver();
  reverbConvolver.buffer = buildKaraokeReverbIR(audioCtx, 1.1);

  const reverbWetGain = audioCtx.createGain();
  reverbWetGain.gain.value = 0.16;

  // Eco sutil complementar (slapback suave filtrado em 3.2 kHz)
  const delayNode = audioCtx.createDelay(0.5);
  delayNode.delayTime.value = 0.145;

  const delayFeedback = audioCtx.createGain();
  delayFeedback.gain.value = 0.16;

  const delayToneFilter = audioCtx.createBiquadFilter();
  delayToneFilter.type = 'lowpass';
  delayToneFilter.frequency.value = 3200;

  const echoWetGain = audioCtx.createGain();
  echoWetGain.gain.value = 0.08;

  const dryMonitorGain = audioCtx.createGain();
  dryMonitorGain.gain.value = 0.92;

  // 6. Limiter final de segurança de teto (threshold -2 dB, ratio 12:1) evita qualquer clipagem
  const safetyLimiter = audioCtx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -2;
  safetyLimiter.knee.value = 0;
  safetyLimiter.ratio.value = 12;
  safetyLimiter.attack.value = 0.002;
  safetyLimiter.release.value = 0.08;

  const masterMonitorGain = audioCtx.createGain();
  masterMonitorGain.gain.value = initialMonitorEnabled ? 0.85 : 0.0;

  // Ligações em série do Ramo B
  micSource.connect(monitorHighpass);
  monitorHighpass.connect(vocalBodyEq);
  vocalBodyEq.connect(vocalPresenceEq);
  vocalPresenceEq.connect(levelingCompressor);
  levelingCompressor.connect(makeupGain);
  makeupGain.connect(expanderGain);

  // Ramo Dry (voz principal nivelada e presente)
  expanderGain.connect(dryMonitorGain);
  dryMonitorGain.connect(safetyLimiter);

  // Ramo Reverb de Sala (cola a voz no instrumental)
  expanderGain.connect(reverbConvolver);
  reverbConvolver.connect(reverbWetGain);
  reverbWetGain.connect(safetyLimiter);

  // Ramo Eco Sutil (slapback controlado)
  expanderGain.connect(delayNode);
  delayNode.connect(delayToneFilter);
  delayToneFilter.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayToneFilter.connect(echoWetGain);
  echoWetGain.connect(safetyLimiter);

  // Saída 1: Alto-falante local (começa MUDO por padrão -> zero microfonia)
  safetyLimiter.connect(masterMonitorGain);
  masterMonitorGain.connect(audioCtx.destination);

  // Saída 2: Stream isolado exclusivo para WebRTC da TV/Projetor
  const tvSendGain = audioCtx.createGain();
  tvSendGain.gain.value = 0.0;
  const tvExternalMixGain = audioCtx.createGain();
  tvExternalMixGain.gain.value = 0.0;
  let tvMediaDest: MediaStreamAudioDestinationNode | null = null;
  try {
    if (typeof audioCtx.createMediaStreamDestination === 'function') {
      tvMediaDest = audioCtx.createMediaStreamDestination();
      safetyLimiter.connect(tvSendGain);
      tvSendGain.connect(tvMediaDest);
      tvExternalMixGain.connect(tvMediaDest);
    }
  } catch {
    tvMediaDest = null;
  }

  let monitorEnabled = initialMonitorEnabled;
  let tvStreamEnabled = false;
  let userVolume = 0.85;
  let gateThreshold = 0.018;
  let lastVoiceDetectedMs = 0;

  function applyOutputGains() {
    // Regra absoluta anti-microfonia: se a voz vai para a TV, alto-falante local fica 100% mudo
    const localTarget = monitorEnabled && !tvStreamEnabled ? userVolume : 0.0;
    const tvTarget = tvStreamEnabled ? userVolume : 0.0;
    masterMonitorGain.gain.setTargetAtTime(localTarget, audioCtx.currentTime, 0.02);
    tvSendGain.gain.setTargetAtTime(tvTarget, audioCtx.currentTime, 0.02);
    tvExternalMixGain.gain.setTargetAtTime(tvStreamEnabled ? 1.0 : 0.0, audioCtx.currentTime, 0.02);
  }

  return {
    analyserDryForYin,
    usingAudioWorklet,
    setMonitorEnabled(enabled: boolean) {
      monitorEnabled = enabled;
      if (enabled) {
        tvStreamEnabled = false;
      }
      applyOutputGains();
    },
    setTvStreamEnabled(enabled: boolean) {
      tvStreamEnabled = enabled;
      if (enabled) {
        monitorEnabled = false;
      }
      applyOutputGains();
    },
    getProcessedTvStream() {
      return tvMediaDest ? tvMediaDest.stream : null;
    },
    getTvExternalInputNode() {
      return tvMediaDest ? tvExternalMixGain : null;
    },
    setMicVolume(volume01: number) {
      userVolume = Math.max(0, Math.min(1.4, volume01));
      applyOutputGains();
    },
    setEchoAmount(amount01: number) {
      const safeAmount = Math.max(0, Math.min(0.4, amount01));
      // Equilibra reverb de sala (mais natural) + eco sutil complementar
      const targetReverb = safeAmount * 0.9;
      const targetEcho = safeAmount * 0.38;
      reverbWetGain.gain.setTargetAtTime(targetReverb, audioCtx.currentTime, 0.025);
      echoWetGain.gain.setTargetAtTime(targetEcho, audioCtx.currentTime, 0.025);
    },
    setGateThreshold(threshold: number) {
      gateThreshold = Math.max(0.01, Math.min(0.08, threshold));
    },
    /**
     * Lê o buffer seco de baixa latência (AudioWorklet se disponível, ou AnalyserNode como fallback)
     * e aplica Expander suave com hold time de 220 ms e piso mínimo 0.12.
     */
    updateGateAndGetRms(buffer: Float32Array<ArrayBuffer>): number {
      if (usingAudioWorklet && workletRingBuffer.length === buffer.length) {
        buffer.set(workletRingBuffer);
      } else {
        analyserDryForYin.getFloatTimeDomainData(buffer);
      }
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);

      const now = performance.now();
      if (rms > gateThreshold) {
        lastVoiceDetectedMs = now;
      }

      const holdActive = now - lastVoiceDetectedMs < EXPANDER_HOLD_MS;
      const targetGain = holdActive ? 1.0 : EXPANDER_FLOOR;
      const smoothing = holdActive ? 0.012 : 0.095;
      expanderGain.gain.setTargetAtTime(targetGain, audioCtx.currentTime, smoothing);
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
        return 'Atraso alto detectado na saída local. Use o Modo TV (/tv), cabo P2/HDMI ou mantenha Voz local desligada.';
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const btOutput = devices.find(
          (d) =>
            d.kind === 'audiooutput' &&
            /bluetooth|airpods|buds|jbl|headset|cast|tv/i.test(d.label)
        );
        if (btOutput) {
          return 'Bluetooth/TV sem fio detectado: para cantar sem atraso, use o Telão (/tv) via Wi-Fi ou cabo P2/HDMI.';
        }
      } catch {
        // navegador não expôs rótulos de saída
      }
      return null;
    },
    destroy() {
      stream.getTracks().forEach((t) => t.stop());
      if (pitchWorkletNode) {
        pitchWorkletNode.port.onmessage = null;
        try {
          pitchWorkletNode.disconnect();
        } catch {
          // já desconectado
        }
      }
      const nodes: AudioNode[] = [
        micSource,
        yinHighpass,
        analyserDryForYin,
        monitorHighpass,
        vocalBodyEq,
        vocalPresenceEq,
        levelingCompressor,
        makeupGain,
        expanderGain,
        reverbConvolver,
        reverbWetGain,
        delayNode,
        delayFeedback,
        delayToneFilter,
        echoWetGain,
        dryMonitorGain,
        safetyLimiter,
        masterMonitorGain,
        tvSendGain,
        tvExternalMixGain,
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
