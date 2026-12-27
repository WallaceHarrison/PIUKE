export interface TvSyncPayload {
  type: 'STATE' | 'LYRIC' | 'SCORE_LIVE' | 'SCORE_FINAL' | 'PING';
  timestampMs: number;
  data: Record<string, unknown>;
}

export type TvConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export class TvBridgeClient {
  private ws: WebSocket | null = null;
  private status: TvConnectionStatus = 'disconnected';
  private onStatusChange?: (status: TvConnectionStatus, detail?: string) => void;

  setStatusListener(listener: (status: TvConnectionStatus, detail?: string) => void) {
    this.onStatusChange = listener;
  }

  getStatus(): TvConnectionStatus {
    return this.status;
  }

  connect(tvIpUrl: string, onMessage?: (msg: TvSyncPayload) => void) {
    this.disconnect();
    const trimmed = tvIpUrl.trim();
    if (!/^wss?:\/\/.+/i.test(trimmed)) {
      this.status = 'error';
      this.onStatusChange?.('error', 'Use um endereço ws:// ou wss:// válido (ex: ws://192.168.1.50:8765).');
      return;
    }

    try {
      this.status = 'connecting';
      this.onStatusChange?.('connecting', 'Conectando à Android TV na rede local...');
      this.ws = new WebSocket(trimmed);

      this.ws.onopen = () => {
        this.status = 'connected';
        this.onStatusChange?.('connected', `Conectado em ${trimmed}`);
        this.send('PING', { app: 'PiuKê Mobile' });
      };

      this.ws.onmessage = (ev) => {
        try {
          onMessage?.(JSON.parse(String(ev.data)) as TvSyncPayload);
        } catch {
          // ignora pacotes malformados
        }
      };

      this.ws.onerror = () => {
        this.status = 'error';
        this.onStatusChange?.('error', 'Não foi possível alcançar a TV neste endereço Wi-Fi.');
      };

      this.ws.onclose = () => {
        if (this.status !== 'error') {
          this.status = 'disconnected';
          this.onStatusChange?.('disconnected', 'Conexão com a TV encerrada.');
        }
        this.ws = null;
      };
    } catch {
      this.status = 'error';
      this.onStatusChange?.('error', 'Falha ao abrir conexão WebSocket local.');
    }
  }

  send(type: TvSyncPayload['type'], data: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, timestampMs: Date.now(), data }));
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.status = 'disconnected';
    this.onStatusChange?.('disconnected');
  }
}
