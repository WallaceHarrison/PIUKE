import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, QrCode, Users, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Button3D } from './ui/DuolingoPrimitives';

interface PartyQrModalProps {
  open: boolean;
  sessionId: string | null;
  creating: boolean;
  error: string | null;
  guestQueueCount: number;
  onCreateSession: () => void;
  onClose: () => void;
}

/**
 * Modal do Modo Festa (QR Code) aberto a partir da Fila do Palco.
 * Permite que convidados escaneiem o QR Code e peçam músicas pelo navegador sem login ou APK.
 */
export function PartyQrModal({
  open,
  sessionId,
  creating,
  error,
  guestQueueCount,
  onCreateSession,
  onClose,
}: PartyQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Usa APP_URL público quando rodando em Capacitor (https://localhost) para o celular do convidado abrir online
  const inviteUrl = sessionId
    ? (() => {
        const origin =
          typeof window !== 'undefined' &&
          !window.location.origin.startsWith('http://localhost') &&
          !window.location.origin.startsWith('https://localhost') &&
          !window.location.origin.startsWith('capacitor://')
            ? window.location.origin
            : 'https://piuke.onrender.com';
        return `${origin.replace(/\/+$/, '')}/festa/${sessionId}`;
      })()
    : '';

  useEffect(() => {
    if (!open) return;
    if (!sessionId && !creating) {
      onCreateSession();
    }
  }, [open, sessionId, creating, onCreateSession]);

  useEffect(() => {
    if (!inviteUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(inviteUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [inviteUrl]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // ignora erro de clipboard
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-label="Convidar amigos para a fila por QR Code"
    >
      <div className="sheet-enter w-full max-w-md bg-[#F4F7FA] border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto pb-safe shadow-2xl">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-[#FFFBEB] border-2 border-[#FDE68A] flex items-center justify-center">
              <QrCode className="w-5 h-5 text-[#D97706]" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
                Modo Festa · Fila por QR Code
              </h2>
              <p className="text-[11px] font-semibold text-[#64748B]">
                Convidados pedem músicas direto no navegador (sem instalar nada)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar QR Code do Modo Festa"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-2xl bg-white border-2 border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {creating && !sessionId ? (
          <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] p-8 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#0099CC]" />
            <p className="text-xs font-bold text-[#475569]">
              Abrindo sala temporária da festa no servidor...
            </p>
          </div>
        ) : error ? (
          <div className="rounded-3xl bg-[#FEF2F2] border-2 border-[#FECACA] p-4 space-y-3 text-center">
            <p className="text-xs font-bold text-[#991B1B]">{error}</p>
            <Button3D type="button" variant="neonBlue" size="sm" onClick={onCreateSession}>
              Tentar novamente
            </Button3D>
          </div>
        ) : (
          <div className="rounded-3xl bg-white border-2 border-[#E2E8F0] border-b-4 p-5 flex flex-col items-center text-center space-y-3.5">
            {qrDataUrl ? (
              <div className="p-2.5 rounded-2xl bg-white border-2 border-[#0F172A] shadow-sm">
                <img
                  src={qrDataUrl}
                  alt="QR Code para pedir músicas na fila do PiuKê"
                  className="w-52 h-52 block"
                />
              </div>
            ) : (
              <div className="w-52 h-52 rounded-2xl bg-[#F4F7FA] flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-[#0099CC]" />
              </div>
            )}

            <div className="space-y-1 w-full">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E0F9FF] border border-[#00D4FF] text-[11px] font-extrabold text-[#007799]">
                <Users className="w-3.5 h-3.5" />
                <span>
                  Sala #{sessionId} · {guestQueueCount}{' '}
                  {guestQueueCount === 1 ? 'pedido na fila' : 'pedidos na fila'}
                </span>
              </div>
              <p className="font-mono text-[11px] text-[#475569] break-all bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 py-2">
                {inviteUrl}
              </p>
            </div>

            <div className="flex items-center gap-2 w-full">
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
                <span>{copied ? 'Link copiado!' : 'Copiar link'}</span>
              </Button3D>
              <Button3D
                type="button"
                variant="neonBlue"
                size="md"
                onClick={onClose}
                className="flex-1"
              >
                Pronto
              </Button3D>
            </div>
          </div>
        )}

        <p className="text-[11px] text-center font-medium text-[#64748B]">
          Os pedidos dos amigos chegam automaticamente na Fila do Palco a cada 4 segundos e a sala
          expira sozinha após 6h sem uso.
        </p>
      </div>
    </div>
  );
}
