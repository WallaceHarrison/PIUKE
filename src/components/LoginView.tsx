import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Lock,
  Mail,
  Mic2,
  Play,
  RefreshCw,
  ShieldCheck,
  User,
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
import { PiukeLogo } from './PiukeMascot';
import { Button3D, GamifiedCard } from './ui/DuolingoPrimitives';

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
  onAuthenticated: (session: UserSession) => void;
  onOpenAndroidInstall?: () => void;
  onReplayIntro?: () => void;
}

export function LoginView({
  bootstrap,
  customMedia,
  onAuthenticated,
  onOpenAndroidInstall,
  onReplayIntro,
}: LoginViewProps) {
  const [step, setStep] = useState<AuthStep>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const trialSongs = bootstrap?.freeTrialSongs ?? 5;
  const priceBrl = bootstrap?.subscriptionPriceBrl ?? 50;
  const annualMonthlyBrl = bootstrap?.annualMonthlyBrl ?? 35;
  const adminUsername = bootstrap?.adminUsername ?? 'wallaceadmin';

  const resetMessages = () => {
    setError(null);
    setInfo(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    triggerTactileFeedback('light');
    setLoading(true);
    try {
      const session = await loginUser(identifier, password);
      onAuthenticated(session);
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
      onAuthenticated(session);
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
      onAuthenticated(session);
    } catch (err) {
      setError((err as Error).message || 'Erro ao configurar senha admin.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full h-12 pl-10 pr-4 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] text-sm font-medium text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#00D4FF] focus:bg-white transition-colors';

  const simpleInputClass =
    'w-full h-12 px-4 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] text-sm font-medium text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#00D4FF] focus:bg-white transition-colors';

  return (
    <div className="min-h-screen-safe bg-[#F4F7FA] text-[#0F172A] pt-safe pb-safe px-safe">
      <div className="max-w-md landscape:max-w-4xl md:max-w-4xl mx-auto min-h-screen-safe px-4 py-4 sm:py-6 flex flex-col justify-between gap-4 sm:gap-5">
        {/* Top Utility Strip */}
        <div className="flex items-center justify-between gap-2">
          {onReplayIntro ? (
            <button
              type="button"
              onClick={() => {
                triggerTactileFeedback('light');
                onReplayIntro();
              }}
              className="min-h-[40px] px-3 rounded-xl bg-white border-2 border-[#E2E8F0] border-b-3 text-xs font-extrabold text-[#0F172A] hover:border-[#00D4FF] flex items-center gap-1.5 transition-all active:translate-y-0.5"
            >
              <Play className="w-3.5 h-3.5 text-[#0099CC] fill-current" />
              <span>Ver abertura</span>
            </button>
          ) : (
            <span />
          )}

          {onOpenAndroidInstall && (
            <PWAInstallButton onOpenModal={onOpenAndroidInstall} variant="compact" />
          )}
        </div>

        {/* Responsive Hero + Auth Form: 1 column in portrait, 2 columns in landscape/tablet */}
        <div className="flex-1 flex flex-col landscape:grid landscape:grid-cols-12 md:grid md:grid-cols-12 landscape:items-center md:items-center justify-center gap-5 lg:gap-8">
          {/* Official New PiuKê Brand + Welcome Speech */}
          <div className="landscape:col-span-5 md:col-span-5 flex flex-col items-center text-center space-y-2.5 sm:space-y-3">
            <PiukeLogo
              customMedia={customMedia}
              size={156}
              variant="bare"
              className="drop-shadow-md [@media(orientation:landscape)_and_(max-height:500px)]:!w-28 [@media(orientation:landscape)_and_(max-height:500px)]:!h-28 sm:!w-44 sm:!h-44"
            />

            <p className="text-xs sm:text-sm font-bold text-[#475569] max-w-xs leading-snug">
              Karaokê móvel com YouTube, letra no ritmo, voz na caixa e nota real YIN!
            </p>
          </div>

          {/* Main 3D Auth Card */}
          <GamifiedCard className="landscape:col-span-7 md:col-span-7 w-full p-5 sm:p-6 space-y-4 sm:space-y-5">
          {(step === 'login' || step === 'register') && (
            <div className="grid grid-cols-2 p-1 rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setStep('login');
                }}
                className={`min-h-[44px] rounded-xl font-display text-sm font-extrabold uppercase tracking-wide transition-all ${
                  step === 'login'
                    ? 'bg-white text-[#0F172A] border-2 border-[#00D4FF] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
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
                className={`min-h-[44px] rounded-xl font-display text-sm font-extrabold uppercase tracking-wide transition-all ${
                  step === 'register'
                    ? 'bg-white text-[#0F172A] border-2 border-[#00D4FF] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                Criar conta
              </button>
            </div>
          )}

          {/* 1. LOGIN */}
          {step === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-0.5">
                <h1 className="text-xl font-extrabold text-[#0F172A]">Entre para cantar</h1>
                <p className="text-xs font-medium text-[#475569]">
                  Acesse com seu usuário ou e-mail cadastrado.
                </p>
              </div>

              {info && (
                <p className="text-xs font-bold text-[#065F46] bg-[#ECFDF5] border-2 border-[#6EE7B7] rounded-2xl px-3.5 py-2.5 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0 text-[#059669]" />
                  <span>{info}</span>
                </p>
              )}

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="login-ident"
                    className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                  >
                    Usuário ou e-mail
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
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
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="login-pass"
                      className="text-xs font-extrabold uppercase tracking-wide text-[#475569]"
                    >
                      Senha
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setStep('forgot_request');
                      }}
                      className="text-xs font-extrabold text-[#0099CC] hover:underline"
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-pass"
                      type="password"
                      required
                      minLength={4}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Sua senha"
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>

              {error && (
                <p className="text-xs font-bold text-[#DC2626] bg-[#FEF2F2] border-2 border-[#FECACA] rounded-xl px-3 py-2" role="alert">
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
                <div className="pt-3 border-t-2 border-[#F1F5F9] flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#64748B]">
                    Dono do app ({adminUsername})?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setPassword('');
                      setPasswordConfirm('');
                      setStep('admin_claim');
                    }}
                    className="text-xs font-extrabold text-[#D97706] hover:underline min-h-[36px] px-1"
                  >
                    Configurar senha Admin
                  </button>
                </div>
              )}
            </form>
          )}

          {/* 2. REGISTER */}
          {step === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="space-y-0.5">
                <h1 className="text-xl font-extrabold text-[#0F172A]">Crie sua conta grátis</h1>
                <p className="text-xs font-medium text-[#475569]">
                  Confirme seu e-mail para liberar {trialSongs} músicas gratuitas no palco.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="reg-user"
                    className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                  >
                    Nome de usuário
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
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
                    className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                  >
                    E-mail válido
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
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

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="reg-pass"
                      className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                    >
                      Senha
                    </label>
                    <input
                      id="reg-pass"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mín. 6 díg."
                      className={simpleInputClass}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-pass-confirm"
                      className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                    >
                      Confirmar
                    </label>
                    <input
                      id="reg-pass-confirm"
                      type="password"
                      required
                      minLength={6}
                      value={passwordConfirm}
                      onChange={(e) => setPasswordConfirm(e.target.value)}
                      placeholder="Repita"
                      className={simpleInputClass}
                    />
                  </div>
                </div>
              </div>

              {error && (
                <p className="text-xs font-bold text-[#DC2626] bg-[#FEF2F2] border-2 border-[#FECACA] rounded-xl px-3 py-2" role="alert">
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
            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setStep('login');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#475569] hover:text-[#0F172A] min-h-[36px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar ao login</span>
              </button>

              <div className="space-y-1">
                <h2 className="text-xl font-extrabold text-[#0F172A]">Confirme seu e-mail</h2>
                <p className="text-xs font-medium text-[#475569]">
                  Digite os 6 dígitos enviados para{' '}
                  <span className="text-[#0F172A] font-bold">{email}</span>.
                </p>
              </div>

              {info && <p className="text-xs text-[#059669] font-bold">{info}</p>}

              {previewCode && (
                <div className="rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] p-3.5 flex items-center justify-between gap-3">
                  <div className="text-xs text-[#92400E]">
                    <span className="block font-extrabold">Código de confirmação:</span>
                    <span>Sem servidor de e-mail ativo</span>
                  </div>
                  <span className="font-mono text-lg font-extrabold tracking-widest text-[#0F172A] tabular-nums">
                    {previewCode}
                  </span>
                </div>
              )}

              <div>
                <label
                  htmlFor="otp-input"
                  className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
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
                  className="w-full h-14 px-4 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-2xl font-bold tracking-[0.45em] text-center text-[#0F172A] placeholder:text-[#CBD5E1] focus:outline-none focus:border-[#00D4FF]"
                />
              </div>

              {error && (
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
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
                className="w-full min-h-[42px] text-xs font-extrabold text-[#0099CC] hover:underline flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reenviar código de 6 dígitos</span>
              </button>
            </form>
          )}

          {/* 4A. FORGOT REQUEST */}
          {step === 'forgot_request' && (
            <form onSubmit={handleForgotRequest} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setStep('login');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#475569] hover:text-[#0F172A] min-h-[36px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar ao login</span>
              </button>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[#D97706] text-xs font-extrabold uppercase">
                  <KeyRound className="w-4 h-4" />
                  <span>Recuperação de conta</span>
                </div>
                <h2 className="text-xl font-extrabold text-[#0F172A]">Esqueci minha senha</h2>
                <p className="text-xs font-medium text-[#475569]">
                  Informe seu e-mail cadastrado para receber o código de redefinição.
                </p>
              </div>

              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-extrabold uppercase tracking-wide text-[#475569] mb-1.5"
                >
                  E-mail cadastrado
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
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
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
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
            <form onSubmit={handleForgotReset} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setStep('forgot_request');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#475569] hover:text-[#0F172A] min-h-[36px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Trocar e-mail</span>
              </button>

              <div className="space-y-1">
                <h2 className="text-xl font-extrabold text-[#0F172A]">Nova senha</h2>
                <p className="text-xs font-medium text-[#475569]">
                  Código enviado para <span className="font-bold text-[#0F172A]">{email}</span>.
                </p>
              </div>

              {info && <p className="text-xs text-[#059669] font-bold">{info}</p>}

              {previewCode && (
                <div className="rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] p-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-[#92400E]">Código de recuperação:</span>
                  <span className="font-mono text-lg font-extrabold tracking-widest text-[#0F172A] tabular-nums">
                    {previewCode}
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <input
                  id="reset-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Código 6 dígitos"
                  className="w-full h-12 px-4 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-lg tracking-[0.35em] text-center text-[#0F172A] focus:outline-none focus:border-[#00D4FF]"
                />
                <input
                  id="reset-pass"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nova senha (mín. 6 caracteres)"
                  className={simpleInputClass}
                />
                <input
                  id="reset-pass-confirm"
                  type="password"
                  required
                  minLength={6}
                  value={passwordConfirm}
                  onChange={(e) => setPasswordConfirm(e.target.value)}
                  placeholder="Confirmar nova senha"
                  className={simpleInputClass}
                />
              </div>

              {error && (
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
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
            <form onSubmit={handleAdminClaim} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[#D97706] text-xs font-extrabold uppercase">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Primeiro acesso administrativo</span>
                </div>
                <h2 className="text-xl font-extrabold text-[#0F172A]">
                  Senha de {adminUsername}
                </h2>
                <p className="text-xs font-medium text-[#475569]">
                  Defina sua senha exclusiva admin para liberar o painel de controle.
                </p>
              </div>

              <div className="space-y-3">
                <input
                  id="admin-pass"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nova senha admin (mín. 6 caracteres)"
                  className={simpleInputClass}
                />
                <input
                  id="admin-pass-confirm"
                  type="password"
                  required
                  minLength={6}
                  value={passwordConfirm}
                  onChange={(e) => setPasswordConfirm(e.target.value)}
                  placeholder="Confirmar senha"
                  className={simpleInputClass}
                />
              </div>

              {error && (
                <p className="text-xs font-bold text-[#DC2626]" role="alert">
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
                  className="w-full min-h-[40px] text-xs font-bold text-[#64748B] hover:text-[#0F172A]"
                >
                  Voltar para entrada comum
                </button>
              </div>
            </form>
          )}
        </GamifiedCard>
        </div>

        {/* Quiet Pricing Metadata Footer */}
        <p className="text-center text-xs font-semibold text-[#64748B]">
          <span className="text-[#D97706] font-extrabold">{trialSongs} músicas grátis</span> · Mensal R${' '}
          {priceBrl.toFixed(2).replace('.', ',')} · Anual R$ {annualMonthlyBrl.toFixed(2).replace('.', ',')}/mês
        </p>
      </div>
    </div>
  );
}
