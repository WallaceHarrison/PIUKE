import { useState } from 'react';
import { Tv, Unplug, Wifi, X } from 'lucide-react';
import { TvBridgeClient, TvConnectionStatus } from '../services/tvSync';
import { Button3D } from './ui/DuolingoPrimitives';

interface TvBridgeModalProps {
  open: boolean;
  bridge: TvBridgeClient;
  status: TvConnectionStatus;
  statusDetail?: string;
  onClose: () => void;
}

export function TvBridgeModal({
  open,
  bridge,
  status,
  statusDetail,
  onClose,
}: TvBridgeModalProps) {
  const [tvUrl, setTvUrl] = useState('ws://192.168.1.50:8765');

  if (!open) return null;

  const isConnected = status === 'connected';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 px-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tv-modal-title"
    >
      <div className="sheet-enter w-full max-w-md md:max-w-lg bg-white border-2 border-[#E2E8F0] rounded-t-3xl sm:rounded-3xl p-6 space-y-5 max-h-[92vh] overflow-y-auto shadow-2xl pb-safe">
        <div className="w-10 h-1.5 bg-[#CBD5E1] rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="tv-modal-title" className="text-xl font-extrabold text-[#0F172A] flex items-center gap-2">
              <Tv className="w-5 h-5 text-[#0099CC]" />
              <span>Conectar Android TV</span>
            </h2>
            <p className="text-xs font-medium text-[#475569]">
              Ponte local Wi-Fi para espelhar letra e placar ao vivo na TV.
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

        <div className="space-y-2.5">
          <label
            htmlFor="tv-ws-url"
            className="block text-xs font-extrabold uppercase tracking-wide text-[#475569]"
          >
            Endereço WebSocket da TV
          </label>
          <input
            id="tv-ws-url"
            type="text"
            value={tvUrl}
            onChange={(e) => setTvUrl(e.target.value)}
            placeholder="ws://192.168.1.50:8765"
            className="w-full h-12 px-4 rounded-2xl bg-[#F8FAFC] border-2 border-[#E2E8F0] font-mono text-sm font-semibold text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#00D4FF]"
          />
          <p className="text-xs font-medium text-[#64748B] leading-relaxed">
            Abra o PiuKê Palco na sua Android TV conectada ao mesmo Wi-Fi e digite o endereço
            mostrado na TV.
          </p>
        </div>

        {statusDetail && (
          <div
            className={`text-xs font-bold px-4 py-3 rounded-2xl border-2 ${
              status === 'connected'
                ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46]'
                : status === 'error'
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
            }`}
          >
            {statusDetail}
          </div>
        )}

        <div className="flex gap-2.5 pt-1">
          {isConnected ? (
            <>
              <Button3D
                type="button"
                variant="neonBlue"
                size="md"
                onClick={() => bridge.send('PING', { test: true })}
                className="flex-1"
              >
                Testar sinal
              </Button3D>
              <Button3D
                type="button"
                variant="danger"
                size="md"
                onClick={() => bridge.disconnect()}
              >
                <Unplug className="w-4 h-4" />
                <span>Sair</span>
              </Button3D>
            </>
          ) : (
            <Button3D
              type="button"
              variant="neonBlue"
              size="lg"
              onClick={() => bridge.connect(tvUrl)}
              disabled={status === 'connecting'}
              className="w-full"
            >
              <Wifi className="w-4 h-4" />
              <span>{status === 'connecting' ? 'Conectando...' : 'Conectar à TV'}</span>
            </Button3D>
          )}
        </div>
      </div>
    </div>
  );
}
