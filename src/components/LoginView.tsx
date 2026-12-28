import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Mic2,
  Play,
  RefreshCw,
  ShieldCheck,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BootstrapStatus,
  claimAdminAccount,
  confirmPasswordReset,
  loginUser,
  registerUser,
  requestPasswordReset,
  resendVerificationCode,
  UserSession,
  verifyEmailCode,
} from '../services/apiClient';
import { CustomMediaSlot } from '../utils/customMediaStore';
import { triggerTactileFeedback } from '../utils/nativeAndroid';
import { PWAInstallButton } from './AndroidInstallModal';
import { CinematicStageCanvas } from './LoginLounge/CinematicStageCanvas';
import { LivingMascotLayer } from './LoginLounge/LivingMascotLayer';
import { LoungeAudioEngine } from './LoginLounge/loungeAudio';
import { createStageBridge } from './LoginLounge/stageBridge';
import { PiukeLogo } from './PiukeMascot';
import { Button3D } from './ui/DuolingoPrimitives';

type AuthStep =
  | 'login'
  | 'register'
  | 'verify_email'
  | 'forgot_request'
  | 'forgot_reset'
  | 'admin_claim';

interface LoginViewProps {
  bootstrap: BootstrapStatus | null;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  onAuthenticated: (session: UserSession, rememberMe?: boolean) => void;
  onOpenAndroidInstall?: () => void;
  onReplayIntro?: () => void;
  /** Dispara flash suave de abertura dos holofotes quando o vídeo de intro termina */
  revealSignal?: number;
  /** Vídeo ambiente opcional em loop por baixo do canvas */
  ambientVideoSrc?: string;
}

export function LoginView({
  bootstrap,
  customMedia,
  onAuthenticated,
  onOpenAndroidInstall,
  onReplayIntro,
  revealSignal = 0,
  ambientVideoSrc,
}: LoginViewProps) {
  const [step, setStep] = useState<AuthStep>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [otpCode, setOtpCode] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [soundMuted, setSoundMuted] = useState(false);

  // Ponte 60fps entre Canvas volumétrico, física do PiuKê e borda superior do card
  const bridge = useMemo(() => createStageBridge(), []);
  const audioRef = useRef<LoungeAudioEngine | null>(null);
  if (!audioRef.current) {
    audioRef.current = new LoungeAudioEngine();
  }

  // CRÍTICO: fecha AudioContext completamente ao sair da tela de login (zero conflito com microfone/YIN)
  useEffect(() => {
    const engine = audioRef.current;
    return () => {
      engine?.dispose();
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(soundMuted);
  }, [soundMuted]);

  useEffect(() => {
    if (revealSignal > 0) {
      bridge.triggerRevealFlash();
    }
  }, [revealSignal, bridge]);

  // Ergonomia mobile: adapta a posição do card quando o teclado virtual Android abre
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const authCardRef = useRef<HTMLDivElement | null>(null);
  const blurTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const baselineHeight = window.innerHeight;
    const handleViewportResize = () => {
      setIsKeyboardOpen(baselineHeight - vv.height > 140);
    };
    vv.addEventListener('resize', handleViewportResize);
    return () => vv.removeEventListener('resize', handleViewportResize);
  }, []);

  useEffect(() => {
    return () => {
      if (blurTimeoutRef.current !== null) {
        window.clearTimeout(blurTimeoutRef.current);
      }
    };
  }, []);

  // Mantém bridge.cardBounds sincronizado com a cápsula de login (borda superior = chão real do palco do PiuKê!)
  useEffect(() => {
    const syncCardBounds = () => {
      const el = authCardRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        bridge.cardBounds = {
          top: r.top,
          left: r.left,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }
    };

    syncCardBounds();
    const rafId = window.requestAnimationFrame(syncCardBounds);
    const timer = window.setTimeout(syncCardBounds, 280);

    let observer: ResizeObserver | null = null;
    if (authCardRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncCardBounds);
      observer.observe(authCardRef.current);
    }

    window.addEventListener('resize', syncCardBounds, { passive: true });
    window.addEventListener('scroll', syncCardBounds, { passive: true });
    window.visualViewport?.addEventListener('resize', syncCardBounds);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('resize', syncCardBounds);
      window.removeEventListener('scroll', syncCardBounds);
      window.visualViewport?.removeEventListener('resize', syncCardBounds);
    };
  }, [bridge, step, isInputFocused, isKeyboardOpen, error, info, previewCode]);

  const handleCardFocusCapture = (e: React.FocusEvent<HTMLDivElement>) => {
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (blurTimeoutRef.current !== null) {
        window.clearTimeout(blurTimeoutRef.current);
        blurTimeoutRef.current = null;
      }
      setIsInputFocused(true);
    }
  };

  const handleCardBlurCapture = () => {
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
    }
    blurTimeoutRef.current = window.setTimeout(() => {
      const activeEl = document.activeElement;
      const stillInCard =
        activeEl !== null &&
        authCardRef.current?.contains(activeEl) &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT');
      if (!stillInCard) {
        setIsInputFocused(false);
      }
    }, 120);
  };

  const loungeCompact = isInputFocused || isKeyboardOpen;

  const trialSongs = bootstrap?.freeTrialSongs ?? 5;
  const priceBrl = bootstrap?.subscriptionPriceBrl ?? 50;
  const annualMonthlyBrl = bootstrap?.annualMonthlyBrl ?? 35;
  const adminUsername = bootstrap?.adminUsername ?? 'wallaceadmin';

  const resetMessages = () => {
    setError(null);
    setInfo(null);
    setShowPassword(false);
    setShowPasswordConfirm(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    triggerTactileFeedback('light');
    setLoading(true);
    try {
      const session = await loginUser(identifier, password);
      onAuthenticated(session, rememberMe);
    } catch (err) {
      const typed = err as Error & {
        needsAdminClaim?: boolean;
        needsEmailVerification?: boolean;
        email?: string;
        previewCode?: string;
      };
      if (typed.needsAdminClaim) {
        setStep('admin_claim');
      } else if (typed.needsEmailVerification && typed.email) {
        setEmail(typed.email);
        setOtpCode('');
        setPreviewCode(typed.previewCode ?? null);
        setInfo('Enviamos um novo código de 6 dígitos para confirmar seu e-mail.');
        setStep('verify_email');
      } else {
        setError(typed.message || 'Erro ao entrar.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (password.length < 6) {
      setError('A senha deve ter no mínimo 6 caracteres.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('As senhas digitadas não conferem.');
      return;
    }
    triggerTactileFeedback('light');
    setLoading(true);
    try {
      const res = await registerUser(username, email, password);
      setEmail(res.email);
      setOtpCode('');
      setPreviewCode(res.previewCode ?? null);
      setInfo(
        res.deliveredByEmail
          ? `Enviamos um código de 6 dígitos para ${res.email}.`
          : `Código de 6 dígitos gerado para ${res.email}.`
      );
      setStep('verify_email');
    } catch (err) {
      setError((err as Error).message || 'Não foi possível criar sua conta.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    triggerTactileFeedback('medium');
    setLoading(true);
    try {
      const session = await verifyEmailCode(email, otpCode);
      onAuthenticated(session, true);
    } catch (err) {
      setError((err as Error).message || 'Código inválido.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    resetMessages();
    setLoading(true);
    try {
      const res = await resendVerificationCode(email);
      setPreviewCode(res.previewCode ?? null);
      setInfo('Novo código de 6 dígitos gerado com sucesso.');
    } catch (err) {
      setError((err as Error).message || 'Erro ao reenviar código.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await requestPasswordReset(email);
      setOtpCode('');
      setPassword('');
      setPasswordConfirm('');
      setPreviewCode(res.previewCode ?? null);
      setInfo(
        res.deliveredByEmail
          ? 'Se o e-mail estiver cadastrado, você receberá o código de 6 dígitos agora.'
          : 'Código de recuperação gerado. Digite os 6 dígitos e defina sua nova senha.'
      );
      setStep('forgot_reset');
    } catch (err) {
      setError((err as Error).message || 'Erro ao solicitar recuperação.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (password.length < 6) {
      setError('A nova senha deve ter no mínimo 6 caracteres.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('As senhas digitadas não conferem.');
      return;
    }
    setLoading(true);
    try {
      await confirmPasswordReset(email, otpCode, password);
      setIdentifier(email);
      setPassword('');
      setPasswordConfirm('');
      setPreviewCode(null);
      setInfo('Senha redefinida com sucesso! Faça login com sua nova senha.');
      setStep('login');
    } catch (err) {
      setError((err as Error).message || 'Não foi possível redefinir a senha.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (password.length < 6) {
      setError('A senha de administrador deve ter no mínimo 6 caracteres.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('As senhas digitadas não conferem.');
      return;
    }
    setLoading(true);
    try {
      const session = await claimAdminAccount(password);
      onAuthenticated(session, true);
    } catch (err) {
      setError((err as Error).message || 'Erro ao configurar senha admin.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full h-11 pl-10 pr-3.5 rounded-2xl bg-[#050A18]/75 border border-cyan-400/25 text-sm font-medium text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00D4FF] focus:bg-[#050A18]/95 transition-colors';

  const passwordInputClass =
    'w-full h-11 pl-10 pr-11 rounded-2xl bg-[#050A18]/75 border border-cyan-400/25 text-sm font-medium text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00D4FF] focus:bg-[#050A18]/95 transition-colors';

  const simpleInputClass =
    'w-full h-11 px-3.5 rounded-2xl bg-[#050A18]/75 border border-cyan-400/25 text-sm font-medium text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00D4FF] focus:bg-[#050A18]/95 transition-colors';

  const simplePasswordInputClass =
    'w-full h-11 pl-3.5 pr-10 rounded-2xl bg-[#050A18]/75 border border-cyan-400/25 text-sm font-medium text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00D4FF] focus:bg-[#050A18]/95 transition-colors';

  return (
    <div className="relative min-h-screen-safe bg-[#050814] text-white overflow-x-hidden">
      {/* CAMADAS 1-5: Motor Cinematográfico 60fps em Canvas (100% tocável em 360° ao redor do login) */}
      <CinematicStageCanvas
        bridge={bridge}
        audio={audioRef.current}
        ambientVideoSrc={ambientVideoSrc}
      />

      {/* CAMADA INTERATIVA: Mascote PiuKê vivo habitando o topo da caixa de login */}
      <LivingMascotLayer
        bridge={bridge}
        audio={audioRef.current}
        isInputFocused={loungeCompact}
        customMedia={customMedia}
      />

      {/* CAMADA UI FLUTUANTE: pointer-events-none nos containers vazios para nunca bloquear toques no palco */}
      <div className="pointer-events-none relative z-30 min-h-screen-safe pt-safe pb-safe px-safe flex flex-col justify-between">
        {/* Barra Superior Discreta */}
        <div className="pointer-events-none w-full max-w-5xl mx-auto px-3.5 sm:px-5 pt-3 sm:pt-4 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-2">
            {onReplayIntro && (
              <button
                type="button"
                onClick={() => {
                  triggerTactileFeedback('light');
                  onReplayIntro();
                }}
                className="min-h-[40px] px-3 rounded-xl bg-[#090F22]/65 hover:bg-[#0F172A]/85 backdrop-blur-md border border-white/15 hover:border-cyan-400/50 text-xs font-extrabold text-white/90 hover:text-white flex items-center gap-1.5 transition-all active:scale-95 shadow-lg"
              >
                <Play className="w-3.5 h-3.5 text-[#00D4FF] fill-current" />
                <span>Ver abertura</span>
              </button>
            )}
          </div>

          {/* Logo oficial PiuKê centralizada sem bloquear toques no palco */}
          <div className="pointer-events-none flex items-center justify-center">
            <PiukeLogo
              customMedia={customMedia}
              size={54}
              variant="bare"
              className="drop-shadow-[0_0_16px_rgba(0,212,255,0.45)]"
            />
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            {onOpenAndroidInstall && (
              <PWAInstallButton onOpenModal={onOpenAndroidInstall} variant="compact" />
            )}
            <button
              type="button"
              onClick={() => {
                triggerTactileFeedback('light');
                setSoundMuted((prev) => !prev);
              }}
              aria-label={soundMuted ? 'Ativar efeitos sonoros do palco' : 'Silenciar efeitos sonoros do palco'}
              title={soundMuted ? 'Ativar som do palco' : 'Silenciar som do palco'}
              className="min-h-[40px] min-w-[40px] rounded-xl bg-[#090F22]/65 hover:bg-[#0F172A]/85 backdrop-blur-md border border-white/15 hover:border-cyan-400/50 text-white/90 hover:text-[#00D4FF] flex items-center justify-center transition-all active:scale-95 shadow-lg"
            >
              {soundMuted ? (
                <VolumeX className="w-4 h-4 text-slate-400" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#00D4FF]" />
              )}
            </button>
          </div>
        </div>

        {/* Espaço vivo aberto acima do card (palco livre onde o PiuKê habita e o usuário brinca com luzes) */}
        <div
          className={`pointer-events-none flex-1 transition-[min-height] duration-300 ${
            loungeCompact ? 'min-h-[76px]' : 'min-h-[185px] sm:min-h-[220px]'
          }`}
        />

        {/* CÁPSULA FLUTUANTE DE LOGIN (terço inferior com margem visível nas laterais e na base) */}
        <div
          className={`pointer-events-none w-full px-3 flex flex-col items-center gap-2.5 transition-[padding] duration-300 ${
            loungeCompact ? 'pb-3' : 'pb-5 sm:pb-7'
          }`}
        >
          <div
            ref={authCardRef}
            onFocusCapture={handleCardFocusCapture}
            onBlurCapture={handleCardBlurCapture}
            className="pointer-events-auto max-w-[344px] w-[88%] mx-auto bg-[#090F22]/55 backdrop-blur-xl border border-cyan-400/30 shadow-[0_0_40px_rgba(0,212,255,0.18)] rounded-3xl p-4 sm:p-5 space-y-3.5"
          >
            {(step === 'login' || step === 'register') && (
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-[#050A18]/65 border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setStep('login');
                  }}
                  className={`min-h-[42px] rounded-xl font-display text-xs sm:text-sm font-extrabold uppercase tracking-wide transition-all ${
                    step === 'login'
                      ? 'bg-[#122042]/90 text-white border border-[#00D4FF]/80 shadow-[0_0_14px_rgba(0,212,255,0.25)]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setStep('register');
                  }}
                  className={`min-h-[42px] rounded-xl font-display text-xs sm:text-sm font-extrabold uppercase tracking-wide transition-all ${
                    step === 'register'
                      ? 'bg-[#122042]/90 text-white border border-[#00D4FF]/80 shadow-[0_0_14px_rgba(0,212,255,0.25)]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Criar conta
                </button>
              </div>
            )}

            {/* 1. LOGIN */}
            {step === 'login' && (
              <form onSubmit={handleLogin} className="space-y-3">
                <div className="space-y-0.5 text-center">
                  <h1 className="text-lg font-extrabold text-white tracking-tight">
                    Entre para cantar
                  </h1>
                  <p className="text-[11px] font-medium text-slate-300">
                    Acesse com seu usuário ou e-mail cadastrado.
                  </p>
                </div>

                {info && (
                  <p className="text-xs font-bold text-emerald-200 bg-emerald-950/70 border border-emerald-400/40 rounded-2xl px-3 py-2 flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span>{info}</span>
                  </p>
                )}

                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="login-ident"
                      className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                    >
                      Usuário ou e-mail
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-ident"
                        type="text"
                        required
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="ex: maria@email.com ou maria.cantora"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="login-pass"
                        className="text-[11px] font-extrabold uppercase tracking-wide text-slate-200"
                      >
                        Senha
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          resetMessages();
                          setStep('forgot_request');
                        }}
                        className="text-[11px] font-extrabold text-[#00D4FF] hover:text-cyan-200 hover:underline"
                      >
                        Esqueci minha senha
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-pass"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Sua senha"
                        className={passwordInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#00D4FF] transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-0.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-4 h-4 accent-[#00D4FF] rounded cursor-pointer"
                    />
                    <span className="text-[11px] font-bold text-slate-200">
                      Manter conectado neste aparelho
                    </span>
                  </label>
                </div>

                {error && (
                  <p
                    className="text-xs font-bold text-red-200 bg-red-950/65 border border-red-400/45 rounded-xl px-3 py-2"
                    role="alert"
                  >
                    {error}
                  </p>
                )}

                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="lg"
                  disabled={loading}
                  className="w-full"
                >
                  <Mic2 className="w-5 h-5" />
                  <span>{loading ? 'Abrindo palco...' : 'Subir no Palco'}</span>
                </Button3D>

                {bootstrap?.adminNeedsClaim && (
                  <div className="pt-2.5 border-t border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-300">
                      Dono ({adminUsername})?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setPassword('');
                        setPasswordConfirm('');
                        setStep('admin_claim');
                      }}
                      className="text-[11px] font-extrabold text-amber-300 hover:underline min-h-[34px] px-1"
                    >
                      Configurar senha Admin
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* 2. REGISTER */}
            {step === 'register' && (
              <form onSubmit={handleRegister} className="space-y-3">
                <div className="space-y-0.5 text-center">
                  <h1 className="text-lg font-extrabold text-white">Crie sua conta grátis</h1>
                  <p className="text-[11px] font-medium text-slate-300">
                    Confirme seu e-mail para liberar {trialSongs} músicas gratuitas no palco.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="reg-user"
                      className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                    >
                      Nome de usuário
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reg-user"
                        type="text"
                        required
                        minLength={3}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="ex: joao.palco"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                    >
                      E-mail válido
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reg-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="voce@email.com"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor="reg-pass"
                        className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                      >
                        Senha
                      </label>
                      <div className="relative">
                        <input
                          id="reg-pass"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Mín. 6 díg."
                          className={simplePasswordInputClass}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#00D4FF]"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="reg-pass-confirm"
                        className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                      >
                        Confirmar
                      </label>
                      <div className="relative">
                        <input
                          id="reg-pass-confirm"
                          type={showPasswordConfirm ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={passwordConfirm}
                          onChange={(e) => setPasswordConfirm(e.target.value)}
                          placeholder="Repita"
                          className={simplePasswordInputClass}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPasswordConfirm((v) => !v)}
                          aria-label={showPasswordConfirm ? 'Ocultar confirmação' : 'Mostrar confirmação'}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#00D4FF]"
                        >
                          {showPasswordConfirm ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {error && (
                  <p
                    className="text-xs font-bold text-red-200 bg-red-950/65 border border-red-400/45 rounded-xl px-3 py-2"
                    role="alert"
                  >
                    {error}
                  </p>
                )}

                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="lg"
                  disabled={loading}
                  className="w-full"
                >
                  <span>{loading ? 'Enviando código...' : 'Criar conta grátis'}</span>
                  <ArrowRight className="w-4 h-4" />
                </Button3D>
              </form>
            )}

            {/* 3. VERIFY EMAIL */}
            {step === 'verify_email' && (
              <form onSubmit={handleVerifyEmail} className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setStep('login');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white min-h-[34px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar ao login</span>
                </button>

                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-white">Confirme seu e-mail</h2>
                  <p className="text-xs font-medium text-slate-300">
                    Digite os 6 dígitos enviados para{' '}
                    <span className="text-white font-bold">{email}</span>.
                  </p>
                </div>

                {info && <p className="text-xs text-emerald-300 font-bold">{info}</p>}

                {previewCode && (
                  <div className="rounded-2xl bg-amber-950/70 border border-amber-400/50 p-3 flex items-center justify-between gap-3">
                    <div className="text-xs text-amber-100">
                      <span className="block font-extrabold">Código de confirmação:</span>
                      <span>Sem servidor de e-mail ativo</span>
                    </div>
                    <span className="font-mono text-lg font-extrabold tracking-widest text-[#FFE600] tabular-nums">
                      {previewCode}
                    </span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="otp-input"
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                  >
                    Código de 6 dígitos
                  </label>
                  <input
                    id="otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full h-13 px-4 rounded-2xl bg-[#050A18]/80 border border-cyan-400/30 font-mono text-2xl font-bold tracking-[0.4em] text-center text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D4FF]"
                  />
                </div>

                {error && (
                  <p className="text-xs font-bold text-red-300" role="alert">
                    {error}
                  </p>
                )}

                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="lg"
                  disabled={loading || otpCode.length !== 6}
                  className="w-full"
                >
                  {loading ? 'Validando...' : `Liberar ${trialSongs} músicas grátis`}
                </Button3D>

                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendCode}
                  className="w-full min-h-[40px] text-xs font-extrabold text-[#00D4FF] hover:text-cyan-200 hover:underline flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reenviar código de 6 dígitos</span>
                </button>
              </form>
            )}

            {/* 4A. FORGOT REQUEST */}
            {step === 'forgot_request' && (
              <form onSubmit={handleForgotRequest} className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setStep('login');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white min-h-[34px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar ao login</span>
                </button>

                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-amber-300 text-xs font-extrabold uppercase">
                    <KeyRound className="w-4 h-4" />
                    <span>Recuperação de conta</span>
                  </div>
                  <h2 className="text-lg font-extrabold text-white">Esqueci minha senha</h2>
                  <p className="text-xs font-medium text-slate-300">
                    Informe seu e-mail cadastrado para receber o código de redefinição.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="forgot-email"
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-200 mb-1"
                  >
                    E-mail cadastrado
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="forgot-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="voce@email.com"
                      className={inputClass}
                    />
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-bold text-red-300" role="alert">
                    {error}
                  </p>
                )}

                <Button3D type="submit" variant="neonBlue" size="lg" disabled={loading} className="w-full">
                  {loading ? 'Enviando...' : 'Enviar código'}
                </Button3D>
              </form>
            )}

            {/* 4B. FORGOT RESET */}
            {step === 'forgot_reset' && (
              <form onSubmit={handleForgotReset} className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setStep('forgot_request');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white min-h-[34px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Trocar e-mail</span>
                </button>

                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-white">Nova senha</h2>
                  <p className="text-xs font-medium text-slate-300">
                    Código enviado para <span className="font-bold text-white">{email}</span>.
                  </p>
                </div>

                {info && <p className="text-xs text-emerald-300 font-bold">{info}</p>}

                {previewCode && (
                  <div className="rounded-2xl bg-amber-950/70 border border-amber-400/50 p-3 flex items-center justify-between gap-3">
                    <span className="text-xs font-bold text-amber-100">Código de recuperação:</span>
                    <span className="font-mono text-lg font-extrabold tracking-widest text-[#FFE600] tabular-nums">
                      {previewCode}
                    </span>
                  </div>
                )}

                <div className="space-y-2.5">
                  <input
                    id="reset-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Código 6 dígitos"
                    className="w-full h-11 px-4 rounded-2xl bg-[#050A18]/80 border border-cyan-400/30 font-mono text-lg tracking-[0.35em] text-center text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D4FF]"
                  />
                  <div className="relative">
                    <input
                      id="reset-pass"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Nova senha (mín. 6 caracteres)"
                      className={simplePasswordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Ocultar nova senha' : 'Mostrar nova senha'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#00D4FF]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="reset-pass-confirm"
                      type={showPasswordConfirm ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={passwordConfirm}
                      onChange={(e) => setPasswordConfirm(e.target.value)}
                      placeholder="Confirmar nova senha"
                      className={simplePasswordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswordConfirm((v) => !v)}
                      aria-label={showPasswordConfirm ? 'Ocultar confirmação' : 'Mostrar confirmação'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#00D4FF]"
                    >
                      {showPasswordConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-bold text-red-300" role="alert">
                    {error}
                  </p>
                )}

                <Button3D
                  type="submit"
                  variant="neonBlue"
                  size="lg"
                  disabled={loading || otpCode.length !== 6}
                  className="w-full"
                >
                  {loading ? 'Salvando...' : 'Salvar nova senha'}
                </Button3D>
              </form>
            )}

            {/* 5. ADMIN CLAIM */}
            {step === 'admin_claim' && (
              <form onSubmit={handleAdminClaim} className="space-y-3.5">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-amber-300 text-xs font-extrabold uppercase">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Primeiro acesso administrativo</span>
                  </div>
                  <h2 className="text-lg font-extrabold text-white">
                    Senha de {adminUsername}
                  </h2>
                  <p className="text-xs font-medium text-slate-300">
                    Defina sua senha exclusiva admin para liberar o painel de controle.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="relative">
                    <input
                      id="admin-pass"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Nova senha admin (mín. 6 caracteres)"
                      className={simplePasswordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Ocultar senha admin' : 'Mostrar senha admin'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#00D4FF]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="admin-pass-confirm"
                      type={showPasswordConfirm ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={passwordConfirm}
                      onChange={(e) => setPasswordConfirm(e.target.value)}
                      placeholder="Confirmar senha"
                      className={simplePasswordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswordConfirm((v) => !v)}
                      aria-label={showPasswordConfirm ? 'Ocultar confirmação' : 'Mostrar confirmação'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#00D4FF]"
                    >
                      {showPasswordConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-bold text-red-300" role="alert">
                    {error}
                  </p>
                )}

                <div className="space-y-2 pt-1">
                  <Button3D type="submit" variant="neonBlue" size="lg" disabled={loading} className="w-full">
                    <span>{loading ? 'Salvando...' : 'Ativar conta admin'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Button3D>
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setStep('login');
                    }}
                    className="w-full min-h-[38px] text-xs font-bold text-slate-300 hover:text-white"
                  >
                    Voltar para entrada comum
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Rodapé discreto de planos sem bloquear toques no cenário */}
          {!loungeCompact && (
            <p className="pointer-events-none text-center text-[11px] font-semibold text-slate-300/85 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
              <span className="text-[#FFE600] font-extrabold">{trialSongs} músicas grátis</span> · Mensal R${' '}
              {priceBrl.toFixed(2).replace('.', ',')} · Anual R$ {annualMonthlyBrl.toFixed(2).replace('.', ',')}/mês
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
