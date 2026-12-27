import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-24 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md flex items-center gap-2 rounded-2xl bg-[#0F172A] border-2 border-[#FFE600] px-4 py-2.5 text-xs font-bold text-[#FFE600] shadow-xl"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Sem internet — faixas demo e músicas locais continuam funcionando.</span>
    </div>
  );
};
