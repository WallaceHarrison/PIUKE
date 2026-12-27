import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, ShieldCheck, Sliders, Users } from 'lucide-react';
import { PIUKE_REACTIONS } from '../config/piukeConfig';
import {
  AdminOverview,
  approveChargeAsAdmin,
  fetchAdminOverview,
  updateAdminSettings,
  updateUserPlanAsAdmin,
} from '../services/apiClient';
import { CustomMediaSlot } from '../utils/customMediaStore';
import { PiukeReactionCard } from './PiukeMascot';
import { Button3D, GamifiedCard } from './ui/DuolingoPrimitives';

interface AdminPanelProps {
  token: string;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  onOpenMediaModal: () => void;
  onSettingsChanged: (
    freeTrialSongs: number,
    subscriptionPriceBrl: number,
    annualPriceBrl: number
  ) => void;
}

function formatBrDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR');
}

export function AdminPanel({
  token,
  customMedia,
  onOpenMediaModal,
  onSettingsChanged,
}: AdminPanelProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [trialSongs, setTrialSongs] = useState(5);
  const [priceBrl, setPriceBrl] = useState('50.00');
  const [annualBrl, setAnnualBrl] = useState('420.00');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminOverview(token);
      setOverview(data);
      setTrialSongs(data.settings.freeTrialSongs);
      setPriceBrl(data.settings.subscriptionPriceBrl.toFixed(2));
      setAnnualBrl((data.settings.annualPriceBrl ?? 420).toFixed(2));
    } catch (err) {
      setError((err as Error).message || 'Erro ao carregar painel.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const parsedPrice = Number(priceBrl.replace(',', '.'));
      const parsedAnnual = Number(annualBrl.replace(',', '.'));
      const res = await updateAdminSettings(token, trialSongs, parsedPrice, parsedAnnual);
      onSettingsChanged(
        res.settings.freeTrialSongs,
        res.settings.subscriptionPriceBrl,
        res.settings.annualPriceBrl
      );
      setFeedback('Configurações salvas e aplicadas.');
      await loadOverview();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleUserAction = async (
    username: string,
    action: 'activate' | 'activate_annual' | 'reset_trial' | 'expire'
  ) => {
    setError(null);
    try {
      await updateUserPlanAsAdmin(token, username, action);
      await loadOverview();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleApproveCharge = async (chargeId: string) => {
    setError(null);
    try {
      await approveChargeAsAdmin(token, chargeId);
      await loadOverview();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#0F172A] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#D97706]" />
            <span>Painel Administrador</span>
          </h2>
          <p className="text-xs font-medium text-[#64748B]">
            Teste grátis, planos e contas cadastradas.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          className="min-h-[40px] px-3 rounded-xl bg-white border-2 border-[#E2E8F0] text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {error && (
        <p className="text-xs font-bold text-[#DC2626]" role="alert">
          {error}
        </p>
      )}
      {feedback && (
        <p className="text-xs font-bold text-[#059669] flex items-center gap-1.5">
          <Check className="w-4 h-4" />
          <span>{feedback}</span>
        </p>
      )}

      <GamifiedCard className="p-4 space-y-4">
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-[#0F172A]">
            <Sliders className="w-4 h-4 text-[#0099CC]" />
            <span>Regras do Teste Grátis &amp; Preços</span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#475569]">
              Músicas grátis para novos cadastros
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setTrialSongs(n)}
                  className={`min-h-[42px] rounded-xl font-mono font-extrabold text-sm border-2 border-b-3 transition-all ${
                    trialSongs === n
                      ? 'bg-[#FFE600] border-[#D97706] text-[#0F172A]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="admin-price" className="block text-xs font-bold text-[#475569]">
                Mensal Pix (R$)
              </label>
              <input
                id="admin-price"
                type="text"
                inputMode="decimal"
                value={priceBrl}
                onChange={(e) => setPriceBrl(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-sm font-bold text-[#0F172A] focus:outline-none focus:border-[#00D4FF]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="admin-annual" className="block text-xs font-bold text-[#475569]">
                Anual total (R$)
              </label>
              <input
                id="admin-annual"
                type="text"
                inputMode="decimal"
                value={annualBrl}
                onChange={(e) => setAnnualBrl(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-sm font-bold text-[#0F172A] focus:outline-none focus:border-[#00D4FF]"
              />
            </div>
          </div>

          <Button3D type="submit" variant="neonBlue" size="md" disabled={saving} className="w-full">
            {saving ? 'Salvando...' : 'Salvar configurações'}
          </Button3D>
        </form>
      </GamifiedCard>

      <GamifiedCard className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#0099CC]" />
            <span>Contas ({overview?.users.length ?? 0})</span>
          </h3>
          <span className="text-[11px] font-bold text-[#64748B]">
            {overview?.pixTestMode ? 'Modo teste' : 'Gateway ativo'}
          </span>
        </div>

        <div className="divide-y divide-[#F1F5F9] max-h-60 overflow-y-auto">
          {overview?.users.map((u) => (
            <div key={u.username} className="py-2.5 flex flex-col gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#0F172A] truncate">
                  {u.username}{' '}
                  <span className="font-medium text-[#64748B]">· {u.email}</span>
                </p>
                <p className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  {u.role === 'admin'
                    ? 'Admin · Ilimitado'
                    : u.planStatus === 'active'
                      ? `Ativo (${u.planType === 'annual' ? 'Anual' : 'Mensal'})${u.validUntil ? ` até ${formatBrDate(u.validUntil)}` : ''}`
                      : u.planStatus === 'trial'
                        ? `Grátis · ${u.trialSongsRemaining} rest.${u.emailVerified ? '' : ' · E-mail pend.'}`
                        : 'Créditos esgotados'}
                </p>
              </div>

              {u.role !== 'admin' && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleUserAction(u.username, 'activate')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#ECFDF5] border border-[#6EE7B7] text-[#065F46] text-[11px] font-extrabold"
                  >
                    +30d
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUserAction(u.username, 'activate_annual')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309] text-[11px] font-extrabold"
                  >
                    +1 Ano
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUserAction(u.username, 'reset_trial')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] text-[11px] font-bold"
                  >
                    Resetar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {overview && overview.charges.length > 0 && (
          <div className="pt-3 border-t-2 border-[#F1F5F9] space-y-2">
            <h4 className="text-xs font-extrabold text-[#475569]">Cobranças recentes</h4>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {overview.charges.map((c) => (
                <div
                  key={c.chargeId}
                  className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-bold text-[#0F172A]">{c.username}</span>{' '}
                    <span className="font-mono text-[#64748B] tabular-nums">
                      · R$ {c.amountBrl.toFixed(2).replace('.', ',')}
                    </span>
                  </div>
                  {c.status === 'paid' ? (
                    <span className="text-[#059669] font-extrabold">Pago</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApproveCharge(c.chargeId)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#00D4FF] text-[#0F172A] font-extrabold"
                    >
                      Aprovar
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </GamifiedCard>

      <GamifiedCard className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#0F172A]">6 Reações do PiuKê</h3>
          <button
            type="button"
            onClick={onOpenMediaModal}
            className="min-h-[36px] px-3 rounded-xl bg-[#0F172A] text-[#FFE600] text-xs font-extrabold"
          >
            Editar GIFs &amp; Som
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
          {PIUKE_REACTIONS.map((r) => (
            <div
              key={r.id}
              className="rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] p-2.5 flex flex-col items-center text-center gap-1.5"
            >
              <PiukeReactionCard reaction={r} customMedia={customMedia} size="sm" />
              <p className="font-mono text-[10px] font-extrabold text-[#D97706] tabular-nums">
                {r.minScore}–{r.maxScore} pts
              </p>
              <p className="text-[11px] font-bold text-[#0F172A] leading-tight">{r.title}</p>
            </div>
          ))}
        </div>
      </GamifiedCard>
    </div>
  );
}
