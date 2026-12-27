import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  checkPixStatus,
  CheckoutStartResult,
  fetchCurrentUser,
  PlanId,
  simulatePlanApproval,
  startPlanCheckout,
  UserSession,
} from '../services/apiClient';
import { triggerTactileFeedback } from '../utils/nativeAndroid';
import { Button3D } from './ui/DuolingoPrimitives';

interface PixPaywallModalProps {
  open: boolean;
  token: string;
  monthlyPriceBrl: number;
  annualPriceBrl: number;
  onClose: () => void;
  onApproved: (
    planStatus: UserSession['planStatus'],
    planType?: 'monthly' | 'annual' | null,
    validUntil?: string | null
  ) => void;
}

export function PixPaywallModal({
  open,
  token,
  monthlyPriceBrl,
  annualPriceBrl,
  onClose,
  onApproved,
}: PixPaywallModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<PlanId>('annual_card');
  const [checkout, setCheckout] = useState<CheckoutStartResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [copied, setCopied] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paidConfirmed, setPaidConfirmed] = useState(false);

  const annualMonthlyEquiv = annualPriceBrl / 12;
  const savingsPct = Math.max(
    0,
    Math.round((1 - annualMonthlyEquiv / Math.max(1, monthlyPriceBrl)) * 100)
  );

  const loadCheckoutForPlan = useCallback(
    async (planId: PlanId) => {
      setLoading(true);
      setError(null);
      setCheckout(null);
      try {
        const res = await startPlanCheckout(token, planId);
        setCheckout(res);
      } catch (err) {
        setError((err as Error).message || 'Falha ao iniciar o pagamento.');
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (!open) {
      setCheckout(null);
      setPaidConfirmed(false);
      setError(null);
      return;
    }
    loadCheckoutForPlan(selectedPlan);
  }, [open, selectedPlan, loadCheckoutForPlan]);

  const verifyPaymentNow = useCallback(async () => {
    if (!open || paidConfirmed) return;
    try {
      if (checkout?.chargeId) {
        const res = await checkPixStatus(token, checkout.chargeId);
        if (res.status === 'paid' || res.planStatus === 'active') {
          setPaidConfirmed(true);
          triggerTactileFeedback('medium');
          window.setTimeout(() => {
            onApproved('active', res.planType ?? null, res.validUntil);
          }, 800);
          return;
        }
      }
      const me = await fetchCurrentUser(token);
      if (me.planStatus === 'active') {
        setPaidConfirmed(true);
        triggerTactileFeedback('medium');
        window.setTimeout(() => {
          onApproved('active', me.planType ?? null, me.validUntil);
        }, 800);
      }
    } catch {
      // ignora erro temporário no polling
    }
  }, [checkout?.chargeId, onApproved, open, paidConfirmed, token]);

  useEffect(() => {
    if (!open || !checkout || paidConfirmed) return;
    const intervalId = window.setInterval(verifyPaymentNow, 3000);
    return () => window.clearInterval(intervalId);
  }, [open, checkout, paidConfirmed, verifyPaymentNow]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!checkout?.pixCopyPaste) return;
    try {
      await navigator.clipboard.writeText(checkout.pixCopyPaste);
      setCopied(true);
      triggerTactileFeedback('light');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copie o código manualmente na caixa abaixo.');
    }
  };

  const handleManualCheck = async () => {
    setCheckingNow(true);
    setError(null);
    await verifyPaymentNow();
    window.setTimeout(() => setCheckingNow(false), 500);
  };

  const handleSimulate = async () => {
    setSimulating(true);
    setError(null);
    try {
      const res = await simulatePlanApproval(token, selectedPlan, checkout?.chargeId);
      setPaidConfirmed(true);
      triggerTactileFeedback('medium');
      window.setTimeout(() => {
        onApproved(res.planStatus, res.planType ?? null, res.validUntil);
      }, 800);
    } catch (err) {
      setError((err as Error).message || 'Erro ao simular aprovação.');
    } finally {
      setSimulating(false);
    }
  };

  const fmtBrl = (v: number) => v.toFixed(2).replace('.', ',');

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plans-modal-title"
    >
      <div className="sheet-enter w-full max-w-md md:max-w-lg bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl pb-safe">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 id="plans-modal-title" className="text-xl font-extrabold text-[#0F172A]">
              Assinar PiuKê Ilimitado
            </h2>
            <p className="text-xs font-medium text-[#475569]">
              Libere músicas sem limite na hora com Pix ou cartão.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl bg-white border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {paidConfirmed ? (
          <div className="rounded-3xl bg-white border-2 border-[#6EE7B7] border-b-4 py-10 px-6 text-center space-y-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ECFDF5] border-2 border-[#34D399] text-[#059669] flex items-center justify-center">
              <Check className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-extrabold text-[#0F172A]">Pagamento aprovado!</h3>
            <p className="text-xs font-medium text-[#475569]">
              Seu acesso ilimitado por{' '}
              {selectedPlan === 'annual_card' ? '365 dias (Anual)' : '30 dias (Mensal)'} está
              liberado.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Escolha do plano">
              <button
                type="button"
                role="radio"
                aria-checked={selectedPlan === 'monthly_pix'}
                onClick={() => setSelectedPlan('monthly_pix')}
                className={`text-left rounded-3xl p-3.5 border-2 border-b-4 transition-all space-y-1 ${
                  selectedPlan === 'monthly_pix'
                    ? 'bg-white border-[#00D4FF]'
                    : 'bg-white border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-extrabold">
                  <span className="text-[#0F172A]">Mensal</span>
                  <span className="text-[#64748B]">30d</span>
                </div>
                <div className="flex items-baseline gap-0.5">
                  <span className="font-mono text-xl font-extrabold text-[#0F172A] tabular-nums">
                    R$ {fmtBrl(monthlyPriceBrl)}
                  </span>
                </div>
                <p className="text-[11px] font-medium text-[#64748B]">Pix instantâneo</p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={selectedPlan === 'annual_card'}
                onClick={() => setSelectedPlan('annual_card')}
                className={`text-left rounded-3xl p-3.5 border-2 border-b-4 transition-all space-y-1 ${
                  selectedPlan === 'annual_card'
                    ? 'bg-[#FFFBEB] border-[#F59E0B]'
                    : 'bg-white border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-extrabold">
                  <span className="text-[#D97706]">Anual · {savingsPct}% OFF</span>
                  <span className="text-[#64748B]">12m</span>
                </div>
                <div className="flex items-baseline gap-0.5">
                  <span className="font-mono text-xl font-extrabold text-[#0F172A] tabular-nums">
                    R$ {fmtBrl(annualMonthlyEquiv)}
                  </span>
                  <span className="text-[11px] font-bold text-[#64748B]">/mês</span>
                </div>
                <p className="text-[11px] font-medium text-[#64748B]">
                  R$ {fmtBrl(annualPriceBrl)}/ano
                </p>
              </button>
            </div>

            {loading ? (
              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] py-10 text-center space-y-3">
                <RefreshCw className="w-7 h-7 mx-auto text-[#0099CC] animate-spin" />
                <p className="text-xs font-bold text-[#475569]">
                  Preparando pagamento seguro...
                </p>
              </div>
            ) : checkout?.mode === 'hosted_checkout' && checkout.checkoutUrl ? (
              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-3.5">
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-[#0F172A] flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-[#0099CC]" />
                    <span>
                      {selectedPlan === 'annual_card'
                        ? 'Checkout Seguro · Cartão 12x ou Pix'
                        : 'Checkout Seguro · Pix'}
                    </span>
                  </p>
                  <p className="text-xs font-medium text-[#475569]">
                    Assim que o pagamento for confirmado, sua conta destrava automaticamente.
                  </p>
                </div>

                <a
                  href={checkout.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[48px] px-5 py-3 rounded-2xl border-2 border-[#0099CC] border-b-4 bg-[#00D4FF] text-[#0F172A] font-display font-extrabold uppercase tracking-wide text-sm flex items-center justify-center gap-2"
                >
                  <span>Pagar R$ {fmtBrl(checkout.amountBrl)}</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            ) : checkout ? (
              <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-4 space-y-4">
                <div className="flex flex-col items-center justify-center">
                  {checkout.qrCodeDataUrl ? (
                    <img
                      src={checkout.qrCodeDataUrl}
                      alt="QR Code Pix para assinatura PiuKê"
                      className="w-44 h-44 object-contain bg-white rounded-2xl border-2 border-[#E2E8F0] p-2"
                    />
                  ) : (
                    <QrCode className="w-36 h-36 text-[#0F172A]" />
                  )}
                  <span className="mt-2.5 text-xs font-mono font-bold text-[#475569] tabular-nums text-center">
                    R$ {fmtBrl(checkout.amountBrl)} ·{' '}
                    {selectedPlan === 'annual_card'
                      ? 'Anual (365 dias)'
                      : 'Mensal (30 dias)'}
                  </span>
                </div>

                {checkout.pixCopyPaste && (
                  <div className="space-y-2">
                    <div className="p-3 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-[11px] text-[#334155] break-all max-h-20 overflow-y-auto">
                      {checkout.pixCopyPaste}
                    </div>
                    <Button3D
                      type="button"
                      variant="neonBlue"
                      size="md"
                      onClick={handleCopy}
                      className="w-full"
                    >
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copied ? 'Código Pix copiado!' : 'Copiar código Pix'}</span>
                    </Button3D>
                  </div>
                )}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-[#64748B] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#059669] shrink-0" />
                <span>Confirmação automática a cada 3s</span>
              </span>
              <button
                type="button"
                disabled={checkingNow}
                onClick={handleManualCheck}
                className="min-h-[40px] px-3 rounded-xl bg-white border-2 border-[#CBD5E1] text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
                <span>Verificar</span>
              </button>
            </div>

            {checkout?.testMode && (
              <div className="pt-2 border-t-2 border-[#E2E8F0] space-y-2">
                <p className="text-[11px] font-semibold text-[#64748B]">
                  Modo prévia ativo (sem gateway real configurado).
                </p>
                <Button3D
                  type="button"
                  variant="gold"
                  size="md"
                  disabled={simulating}
                  onClick={handleSimulate}
                  className="w-full"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {simulating ? 'Liberando...' : 'Simular pagamento aprovado'}
                  </span>
                </Button3D>
              </div>
            )}
          </>
        )}

        {error && (
          <p className="text-xs font-bold text-[#DC2626]" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
