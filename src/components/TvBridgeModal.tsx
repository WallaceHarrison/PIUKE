import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Tv, Unplug, Wifi, X } from 'lucide-react';
import QRCode from 'qrcode';
import { TvBridgeClient, TvConnectionStatus } from '../services/tvSync';
import { Button3D } from './ui/DuolingoPrimitives';

interface TvBridgeModalProps {
  open: boolean;
  authToken: string;
  bridge: TvBridgeClient;
  status: TvConnectionStatus;
  roomCode: string | null;
  statusDetail?: string;
  onClose: () => void;
}

export function TvBridgeModal({
  open,
  authToken,
  bridge,
  status,
  roomCode,
  statusDetail,
  onClose,
}: TvBridgeModalProps) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const publicOrigin =
    typeof window !== 'undefined' &&
    !window.location.origin.startsWith('http://localhost') &&
    !window.location.origin.startsWith('https://localhost') &&
    !window.location.origin.startsWith('capacitor://')
      ? window.location.origin
      : 'https://piuke.onrender.com';

  const tvBaseUrl = `${publicOrigin.replace(/\/+$/, '')}/tv`;
  const directTvUrl = roomCode ? `${tvBaseUrl}/${roomCode}` : tvBaseUrl;

  useEffect(() => {
    if (!open || roomCode || loading || !authToken) return;
    setLoading(true);
    setErr(null);
    bridge
      .createRoom(authToken)
      .catch((e) => setErr((e as Error).message || 'Falha ao gerar código da TV.'))
      .finally(() => setLoading(false));
  }, [authToken, bridge, loading, open, roomCode]);

  useEffect(() => {
    if (!open || !roomCode) {
      setQrUrl(null);
      return;
    }
    QRCode.toDataURL(directTvUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(null));
  }, [directTvUrl, open, roomCode]);

  if (!open) return null;

  const isConnected = status === 'connected';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(directTvUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignora caso clipboard não esteja disponível
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tv-modal-title"
    >
      <div className="sheet-enter w-full max-w-md md:max-w-lg bg-white border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-6 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl pb-safe">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="tv-modal-title"
              className="text-xl font-extrabold text-[#0F172A] flex items-center gap-2"
            >
              <Tv className="w-5 h-5 text-[#0099CC]" />
              <span>Conectar TV / Projetor</span>
            </h2>
            <p className="text-xs font-medium text-[#475569]">
              Instrumental e sua voz saem juntos na TV; o celular fica mudo (zero microfonia).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl bg-[#F4F7FA] border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading && !roomCode ? (
          <div className="py-10 flex flex-col items-center gap-2 text-xs font-bold text-[#475569]">
            <Loader2 className="w-6 h-6 animate-spin text-[#0099CC]" />
            <span>Abrindo sala do Telão...</span>
          </div>
        ) : (
          <div className="rounded-3xl bg-[#F8FAFC] border-2 border-[#E2E8F0] p-4 flex flex-col items-center text-center space-y-3">
            <p className="text-xs font-bold text-[#475569] leading-relaxed">
              1. Na Smart TV, projetor ou notebook, abra{' '}
              <span className="font-mono text-[#007799] break-all">{tvBaseUrl}</span>
            </p>
            <p className="text-xs font-bold text-[#475569]">2. Digite o código de 4 dígitos:</p>
            <div className="px-6 py-2.5 rounded-2xl bg-[#0F172A] border-2 border-black font-mono text-4xl font-black tracking-[0.35em] text-[#FFE600] tabular-nums">
              {roomCode || '----'}
            </div>
            {qrUrl && (
              <img
                src={qrUrl}
                alt="QR Code para abrir o Telão do PiuKê"
                className="w-40 h-40 rounded-2xl border-2 border-[#E2E8F0] bg-white p-1.5"
              />
            )}
            <p className="text-[11px] font-medium text-[#64748B]">
              Funciona sem instalar nada na TV. Mantenha o celular a 1,5–2 m das caixas de som.
            </p>
          </div>
        )}

        {(statusDetail || err) && (
          <div
            className={`text-xs font-bold px-4 py-3 rounded-2xl border-2 ${
              isConnected
                ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46]'
                : err
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                  : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
            }`}
          >
            {err || statusDetail}
          </div>
        )}

        <div className="flex gap-2.5 pt-1">
          <Button3D
            type="button"
            variant="white"
            size="md"
            onClick={handleCopy}
            className="flex-1"
          >
            {copied ? (
              <Check className="w-4 h-4 text-[#059669]" />
            ) : (
              <Copy className="w-4 h-4 text-[#0099CC]" />
            )}
            <span>{copied ? 'Link copiado' : 'Copiar link /tv'}</span>
          </Button3D>
          {roomCode ? (
            <Button3D
              type="button"
              variant="danger"
              size="md"
              onClick={() => bridge.disconnect()}
            >
              <Unplug className="w-4 h-4" />
              <span>Desconectar</span>
            </Button3D>
          ) : (
            <Button3D
              type="button"
              variant="neonBlue"
              size="md"
              onClick={() => {
                setErr(null);
                setLoading(true);
                bridge
                  .createRoom(authToken)
                  .catch((e) => setErr((e as Error).message || 'Falha ao gerar código da TV.'))
                  .finally(() => setLoading(false));
              }}
            >
              <Wifi className="w-4 h-4" />
              <span>Gerar código</span>
            </Button3D>
          )}
        </div>
      </div>
    </div>
  );
}
