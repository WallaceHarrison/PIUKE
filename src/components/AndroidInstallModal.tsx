import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Mic,
  MicOff,
  Package,
  Smartphone,
  Tablet,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import { APP_CONFIG } from '../config/piukeConfig';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isNativeAndroid } from '../utils/nativeAndroid';
import { detectPitchYIN } from '../utils/yinPitch';

type ModalTab = 'install' | 'diagnostic' | 'apk';

interface AndroidInstallModalProps {
  open: boolean;
  onClose: () => void;
}

const CAPACITOR_COMMANDS = `npm install
npm run build
npx cap add android
npx cap sync android
npx cap open android`;

export const PWAInstallButton: React.FC<{
  onOpenModal: () => void;
  variant?: 'header' | 'compact' | 'card';
}> = ({ onOpenModal, variant = 'header' }) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const runningNative = isNativeAndroid();

  const handleClick = async () => {
    if (isInstallable && !runningNative) {
      const outcome = await install();
      if (outcome === 'accepted') return;
    }
    onOpenModal();
  };

  if ((isInstalled || runningNative) && variant !== 'card') {
    return null;
  }

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-white border-2 border-[#E2E8F0] border-b-3 text-[#0F172A] text-xs font-extrabold hover:border-[#00D4FF] active:translate-y-0.5 transition-all whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 text-[#0099CC]" />
        <span>{isInstallable ? 'Instalar App Android' : 'App Android / APK'}</span>
      </button>
    );
  }

  if (variant === 'card') {
    return (
      <button
        type="button"
        onClick={handleClick}
        className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-4 text-[#0F172A] font-display text-xs font-extrabold uppercase tracking-wide hover:bg-[#22DCFF] active:border-b-2 active:translate-y-[2px] transition-all flex items-center justify-center gap-2"
      >
        <Tablet className="w-4 h-4" />
        <span>
          {runningNative
            ? 'Diagnóstico de Hardware Android'
            : isInstalled
              ? 'Diagnóstico & Gerar .APK'
              : isInstallable
                ? 'Instalar App no Android agora'
                : 'Instalar Tablet / Gerar .APK'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 text-sm font-bold text-[#475569] hover:text-[#0F172A] transition-colors"
    >
      <Tablet className="w-4 h-4 text-[#0099CC]" />
      <span>{isInstallable ? 'Instalar App' : 'App Android'}</span>
    </button>
  );
};

export function AndroidInstallModal({ open, onClose }: AndroidInstallModalProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const runningNative = isNativeAndroid();
  const [tab, setTab] = useState<ModalTab>(runningNative ? 'diagnostic' : 'install');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);
  const [repoUrlInput, setRepoUrlInput] = useState(() => {
    try {
      return localStorage.getItem('piuke_github_repo_url') || '';
    } catch {
      return '';
    }
  });

  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micPitchHz, setMicPitchHz] = useState<number | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [audioPlayed, setAudioPlayed] = useState(false);
  const [apiHealth, setApiHealth] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle');
  const [apiLatencyMs, setApiLatencyMs] = useState<number | null>(null);
  const [screenInfo, setScreenInfo] = useState('');

  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (!open || !appUrl) return;
    QRCode.toDataURL(appUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [open, appUrl]);

  useEffect(() => {
    if (!open) {
      stopMicTest();
      return;
    }
    const updateScreen = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const orient = w >= h ? 'Paisagem (horizontal)' : 'Retrato (vertical)';
      setScreenInfo(`${w}×${h}px · ${orient}`);
    };
    updateScreen();
    window.addEventListener('resize', updateScreen);
    return () => {
      window.removeEventListener('resize', updateScreen);
      stopMicTest();
    };
  }, [open]);

  const stopMicTest = () => {
    if (micRafRef.current !== null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    setMicActive(false);
    setMicLevel(0);
    setMicPitchHz(null);
  };

  const toggleMicTest = async () => {
    if (micActive) {
      stopMicTest();
      return;
    }
    setMicError(null);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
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
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 90;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(highpass);
      highpass.connect(analyser);

      micStreamRef.current = stream;
      micCtxRef.current = ctx;
      setMicActive(true);

      const buf = new Float32Array(analyser.fftSize);
      const loop = () => {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) {
          sumSq += buf[i] * buf[i];
        }
        const rms = Math.sqrt(sumSq / buf.length);
        setMicLevel(Math.min(100, Math.round(rms * 550)));
        if (rms > 0.014) {
          const pitch = detectPitchYIN(buf, ctx.sampleRate);
          setMicPitchHz(
            pitch.freqHz && pitch.freqHz >= 75 && pitch.freqHz <= 1100
              ? Math.round(pitch.freqHz)
              : null
          );
        } else {
          setMicPitchHz(null);
        }
        micRafRef.current = requestAnimationFrame(loop);
      };
      micRafRef.current = requestAnimationFrame(loop);
    } catch {
      setMicError(
        'Não foi possível acessar o microfone. Verifique a permissão de microfone do aparelho.'
      );
      stopMicTest();
    }
  };

  const playTestChime = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.14;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.3);
      });
      setAudioPlayed(true);
      window.setTimeout(() => {
        ctx.close().catch(() => {});
      }, 950);
    } catch {
      setAudioPlayed(false);
    }
  };

  const checkServerHealth = async () => {
    setApiHealth('checking');
    const started = performance.now();
    try {
      const res = await fetch(`${APP_CONFIG.API_BASE_URL}/api/health`);
      if (!res.ok) throw new Error('status');
      const data = (await res.json()) as { ok?: boolean };
      if (!data?.ok) throw new Error('health');
      setApiLatencyMs(Math.round(performance.now() - started));
      setApiHealth('ok');
    } catch {
      setApiHealth('error');
      setApiLatencyMs(null);
    }
  };

  const handleNativeInstall = async () => {
    setInstallFeedback(null);
    const result = await install();
    if (result === 'accepted') {
      setInstallFeedback(
        'Instalação iniciada! O ícone do PiuKê aparecerá na tela inicial do seu tablet.'
      );
    } else if (result === 'dismissed') {
      setInstallFeedback('Instalação cancelada. Você pode tocar novamente quando quiser.');
    } else {
      setInstallFeedback(
        'Use o menu do navegador no tablet (⋮ → "Instalar aplicativo" ou "Adicionar à tela inicial").'
      );
    }
  };

  const copyText = async (text: string, which: 'url' | 'cmd') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2000);
      } else {
        setCopiedCmd(true);
        window.setTimeout(() => setCopiedCmd(false), 2000);
      }
    } catch {
      // ignore
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="android-install-title"
    >
      <div className="sheet-enter w-full max-w-md md:max-w-lg bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col pb-safe">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto mt-3 sm:hidden" />

        {/* Header */}
        <div className="px-5 py-4 bg-white border-b-2 border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#E0F9FF] border-2 border-[#00D4FF] flex items-center justify-center shrink-0">
              <Tablet className="w-5 h-5 text-[#007799]" />
            </div>
            <div className="min-w-0">
              <h2
                id="android-install-title"
                className="font-display text-base font-extrabold text-[#0F172A] truncate"
              >
                App Android &amp; Diagnóstico
              </h2>
              <p className="text-xs font-medium text-[#64748B] truncate">
                WebAPK imediato, testes de áudio e .APK Capacitor
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-w-[44px] min-h-[44px] rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2.5 bg-white border-b-2 border-[#E2E8F0] flex gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'install', label: '1. Instalar', icon: Download },
              { id: 'diagnostic', label: '2. Testar Hardware', icon: Mic },
              { id: 'apk', label: '3. Baixar .APK', icon: Package },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[40px] px-3.5 py-2 font-display text-xs font-extrabold rounded-t-xl border-b-4 transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  active
                    ? 'border-[#00D4FF] text-[#007799] bg-[#E0F9FF]/60'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {tab === 'install' && (
            <>
              {runningNative || isInstalled ? (
                <div className="rounded-3xl bg-[#ECFDF5] border-2 border-[#10B981] border-b-4 p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-[#065F46]">
                      {runningNative
                        ? 'Rodando como aplicativo Android nativo (Capacitor)!'
                        : 'PiuKê já está rodando instalado neste aparelho!'}
                    </p>
                    <p className="text-xs font-medium text-[#047857]">
                      Abra a aba <strong>2. Testar Hardware</strong> para validar microfone YIN,
                      alto-falantes e latência da rede.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3">
                  <div>
                    <p className="font-display text-sm font-extrabold text-[#0F172A]">
                      Instalação direta no Tablet Android (WebAPK)
                    </p>
                    <p className="text-xs text-[#475569] mt-0.5">
                      Instala o ícone do PiuKê na tela inicial em tela cheia, sem barra do Chrome,
                      com acesso imediato ao microfone e YouTube.
                    </p>
                  </div>

                  {isInstallable ? (
                    <button
                      type="button"
                      onClick={handleNativeInstall}
                      className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-4 text-[#0F172A] font-display font-extrabold text-sm uppercase tracking-wide active:border-b-2 active:translate-y-[2px] transition-all flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>Instalar PiuKê neste aparelho</span>
                    </button>
                  ) : isIOS ? (
                    <div className="rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] p-3.5 text-xs text-[#475569] space-y-1.5">
                      <p className="font-extrabold text-[#0F172A]">No iPad / iPhone (Safari):</p>
                      <p>
                        1. Toque no botão <strong className="text-[#0F172A]">Compartilhar</strong> na
                        barra do Safari.
                      </p>
                      <p>
                        2. Role para baixo e toque em{' '}
                        <strong className="text-[#0F172A]">Adicionar à Tela de Início</strong>.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] p-3.5 text-xs text-[#475569] space-y-1.5">
                      <p className="font-extrabold text-[#0F172A]">
                        {isAndroid
                          ? 'Como instalar agora no Chrome do seu Tablet:'
                          : 'Abra este link no Chrome do seu Tablet Android:'}
                      </p>
                      <p>
                        1. Abra o link abaixo no <strong className="text-[#0F172A]">Google Chrome</strong> do tablet.
                      </p>
                      <p>
                        2. Toque no menu <strong className="text-[#0F172A]">⋮</strong> e escolha{' '}
                        <strong className="text-[#0F172A]">Instalar aplicativo</strong>.
                      </p>
                      <p>
                        3. O ícone oficial do <strong className="text-[#0F172A]">PiuKê</strong> aparecerá na gaveta Android.
                      </p>
                    </div>
                  )}

                  {installFeedback && (
                    <p className="text-xs font-bold text-[#007799]">{installFeedback}</p>
                  )}
                </div>
              )}

              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 flex flex-col items-center gap-4 text-center">
                {qrDataUrl && (
                  <div className="p-2.5 bg-white border-2 border-[#E2E8F0] rounded-2xl shrink-0">
                    <img
                      src={qrDataUrl}
                      alt="QR Code para abrir o PiuKê no tablet Android"
                      className="w-36 h-36 rounded-lg"
                    />
                  </div>
                )}
                <div className="space-y-2.5 flex-1 min-w-0">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0F172A] text-[#FFE600] text-xs font-extrabold">
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Escaneie com a câmera do Tablet</span>
                  </div>
                  <p className="text-xs text-[#475569]">
                    Aponte a câmera do tablet para o QR Code ou copie o endereço para instalar no
                    Google Chrome em segundos.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 justify-center">
                    <button
                      type="button"
                      onClick={() => copyText(appUrl, 'url')}
                      className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-3 text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 active:translate-y-0.5 transition-all"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Link copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar link do app</span>
                        </>
                      )}
                    </button>
                    <a
                      href={appUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-white border-2 border-[#CBD5E1] border-b-3 hover:border-[#00D4FF] text-xs font-extrabold text-[#0F172A] inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir em nova aba</span>
                    </a>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'diagnostic' && (
            <div className="space-y-3.5">
              <p className="text-xs font-medium text-[#475569]">
                Valide microfone YIN, alto-falantes/TV e conexão com o servidor diretamente no seu
                aparelho Android.
              </p>

              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-extrabold text-[#0F172A]">
                      1. Microfone + Leitura YIN
                    </p>
                    <p className="text-xs text-[#64748B]">
                      Cante ou fale uma nota para medir o nível e a frequência em Hz.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={toggleMicTest}
                    className={`min-h-[44px] px-3.5 py-2 rounded-2xl border-2 border-b-4 text-xs font-extrabold flex items-center gap-1.5 shrink-0 active:border-b-2 active:translate-y-[2px] transition-all ${
                      micActive
                        ? 'bg-[#FF4B4B] border-[#CC2929] text-white'
                        : 'bg-[#00D4FF] border-[#0099CC] text-[#0F172A]'
                    }`}
                  >
                    {micActive ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>{micActive ? 'Parar' : 'Testar mic'}</span>
                  </button>
                </div>

                {micActive && (
                  <div className="space-y-2 pt-1">
                    <div className="h-3.5 rounded-full bg-[#E2E8F0] overflow-hidden border border-[#CBD5E1]">
                      <div
                        className="h-full bg-[#00D4FF] transition-all duration-75"
                        style={{ width: `${Math.max(4, micLevel)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs font-mono text-[#475569] tabular-nums">
                      <span>Volume captado: {micLevel}%</span>
                      <span className="font-extrabold text-[#007799]">
                        {micPitchHz ? `Nota: ${micPitchHz} Hz` : 'Aguardando voz...'}
                      </span>
                    </div>
                  </div>
                )}

                {micError && <p className="text-xs font-bold text-[#DC2626]">{micError}</p>}
              </div>

              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    2. Saída de Áudio / Bluetooth
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {audioPlayed
                      ? 'Acorde reproduzido! Se você ouviu, o áudio está pronto.'
                      : 'Toca um acorde curto para confirmar a saída de som.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={playTestChime}
                  className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#FFE600] border-2 border-[#D97706] border-b-4 text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 shrink-0 active:border-b-2 active:translate-y-[2px]"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Tocar som</span>
                </button>
              </div>

              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    3. Servidor PiuKê e YouTube
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {apiHealth === 'ok' && apiLatencyMs !== null
                      ? `Online e respondendo em ${apiLatencyMs} ms.`
                      : apiHealth === 'error'
                        ? 'Sem resposta do servidor. Verifique o Wi-Fi.'
                        : 'Testa a conexão com o catálogo YouTube e login.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={checkServerHealth}
                  disabled={apiHealth === 'checking'}
                  className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-white border-2 border-[#CBD5E1] border-b-4 hover:border-[#00D4FF] text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 shrink-0"
                >
                  <Wifi className="w-3.5 h-3.5 text-[#0099CC]" />
                  <span>{apiHealth === 'checking' ? 'Testando...' : 'Testar rede'}</span>
                </button>
              </div>

              <div className="rounded-2xl bg-white border-2 border-[#E2E8F0] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
                <span>
                  Tela:{' '}
                  <strong className="text-[#0F172A] font-mono tabular-nums">{screenInfo}</strong>
                </span>
                <span>
                  Modo:{' '}
                  <strong className="text-[#D97706]">
                    {runningNative
                      ? 'App Nativo Android'
                      : isInstalled
                        ? 'App Instalado (Tela Cheia)'
                        : 'Navegador'}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {tab === 'apk' && (
            <div className="space-y-4">
              {(() => {
                const cleaned = repoUrlInput.trim().replace(/\/+$/, '');
                const ghMatch = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/i.exec(
                  cleaned
                );
                const repoBase = ghMatch ? `https://github.com/${ghMatch[1]}/${ghMatch[2]}` : null;
                const releasesUrl = repoBase ? `${repoBase}/releases` : null;
                const directApkUrl = repoBase
                  ? `${repoBase}/releases/latest/download/PiuKe-Android.apk`
                  : null;

                return (
                  <>
                    <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3">
                      <p className="font-display text-sm font-extrabold text-[#0F172A]">
                        Baixar PiuKe-Android.apk pelo GitHub Releases
                      </p>
                      <p className="text-xs text-[#475569] leading-relaxed">
                        Ao sincronizar o projeto pelo botão <strong>GitHub</strong>, o workflow
                        compila automaticamente o pacote{' '}
                        <strong className="text-[#0F172A]">PiuKe-Android.apk</strong> com a logo
                        nova do PiuKê, rotação vertical/horizontal e conexão direta com este
                        servidor, publicando o botão de download na aba <strong>Releases</strong>.
                      </p>

                      <div className="space-y-1.5 pt-1">
                        <label
                          htmlFor="piuke-github-repo-input"
                          className="block text-xs font-extrabold text-[#0F172A]"
                        >
                          Cole o link do seu repositório GitHub (opcional):
                        </label>
                        <input
                          id="piuke-github-repo-input"
                          type="url"
                          value={repoUrlInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRepoUrlInput(val);
                            try {
                              localStorage.setItem('piuke_github_repo_url', val);
                            } catch {
                              // ignore
                            }
                          }}
                          placeholder="https://github.com/seu-usuario/piuke"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#F4F7FA] border-2 border-[#CBD5E1] focus:border-[#00D4FF] focus:outline-none text-xs font-mono text-[#0F172A]"
                        />
                      </div>

                      {directApkUrl && releasesUrl ? (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <a
                            href={directApkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 min-h-[46px] px-4 py-2.5 rounded-2xl bg-[#00D4FF] border-2 border-[#0099CC] border-b-4 text-[#0F172A] font-display text-xs font-extrabold uppercase tracking-wide flex items-center justify-center gap-2 active:border-b-2 active:translate-y-[2px] transition-all"
                          >
                            <Download className="w-4 h-4" />
                            <span>Baixar PiuKe-Android.apk</span>
                          </a>
                          <a
                            href={releasesUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[46px] px-4 py-2.5 rounded-2xl bg-white border-2 border-[#CBD5E1] border-b-4 hover:border-[#00D4FF] text-[#0F172A] font-display text-xs font-extrabold flex items-center justify-center gap-1.5"
                          >
                            <ExternalLink className="w-4 h-4" />
                            <span>Abrir Releases</span>
                          </a>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-[#64748B]">
                          Depois de enviar para o GitHub, aguarde ~2 minutos a aba{' '}
                          <strong className="text-[#0F172A]">Actions</strong> finalizar e abra{' '}
                          <strong className="text-[#0F172A]">Releases</strong> no repositório para
                          baixar o APK direto no tablet.
                        </p>
                      )}
                    </div>

                    <details className="rounded-3xl bg-[#0F172A] border-2 border-black p-4">
                      <summary className="text-xs font-extrabold text-[#FFE600] cursor-pointer select-none">
                        Avançado: compilar manualmente no Android Studio
                      </summary>
                      <div className="mt-3 space-y-3">
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => copyText(CAPACITOR_COMMANDS, 'cmd')}
                            className="min-h-[34px] px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white flex items-center gap-1"
                          >
                            {copiedCmd ? (
                              <>
                                <Check className="w-3 h-3 text-[#00D4FF]" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="text-xs font-mono leading-relaxed overflow-x-auto text-[#E2E8F0]">
                          {CAPACITOR_COMMANDS}
                        </pre>
                      </div>
                    </details>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
