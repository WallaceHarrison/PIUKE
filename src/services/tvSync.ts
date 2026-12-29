import { APP_CONFIG } from '../config/piukeConfig';

export type TvDisplayMode = 'telao' | 'espelho';

export interface TvSyncPayload {
  type:
    | 'CONNECTED'
    | 'TV_JOINED'
    | 'TV_LEFT'
    | 'LOAD_TRACK'
    | 'STATE'
    | 'SEEK'
    | 'LYRIC'
    | 'SCORE_LIVE'
    | 'SCORE_FINAL'
    | 'TV_MODE'
    | 'TV_MIXER'
    | 'TV_TIME'
    | 'PING'
    | 'RTC_OFFER'
    | 'RTC_ANSWER'
    | 'RTC_ICE'
    | 'RTC_STOP';
  timestampMs: number;
  data: Record<string, unknown>;
}

export type TvConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'waiting_tv'
  | 'connected'
  | 'error';

const CONNECTED_ONLY_TELEMETRY_TYPES = new Set<TvSyncPayload['type']>(['LYRIC', 'SCORE_LIVE']);

export class TvBridgeClient {
  private es: EventSource | null = null;
  private pc: RTCPeerConnection | null = null;
  private roomCode: string | null = null;
  private authToken: string | null = null;
  private status: TvConnectionStatus = 'disconnected';
  private onStatusChange?: (
    status: TvConnectionStatus,
    detail?: string,
    code?: string | null
  ) => void;
  private eventListeners = new Set<(msg: TvSyncPayload) => void>();
  private pendingVoiceStream: MediaStream | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;

  setStatusListener(
    listener: (status: TvConnectionStatus, detail?: string, code?: string | null) => void
  ) {
    this.onStatusChange = listener;
  }

  subscribeEvents(listener: (msg: TvSyncPayload) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private emitEvent(msg: TvSyncPayload) {
    for (const fn of this.eventListeners) {
      try {
        fn(msg);
      } catch {
        // ignora erro de listener isolado
      }
    }
  }

  private async drainPendingIceCandidates(pc: RTCPeerConnection): Promise<void> {
    if (!this.remoteDescriptionSet || this.pendingIceCandidates.length === 0) return;
    const queued = this.pendingIceCandidates.splice(0, this.pendingIceCandidates.length);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignora candidato expirado após troca de oferta
      }
    }
  }

  getStatus(): TvConnectionStatus {
    return this.status;
  }

  getRoomCode(): string | null {
    return this.roomCode;
  }

  async createRoom(authToken: string): Promise<string> {
    this.disconnect();
    this.authToken = authToken;
    this.status = 'connecting';
    this.onStatusChange?.('connecting', 'Gerando código do Telão...', null);

    const res = await fetch(`${APP_CONFIG.API_BASE_URL}/api/tv/room`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = (await res.json().catch(() => null)) as {
      code?: string;
      tvConnected?: boolean;
      error?: string;
    } | null;

    if (!res.ok || !data?.code) {
      this.authToken = null;
      this.status = 'error';
      const msg = data?.error || 'Não foi possível criar a sala de TV.';
      this.onStatusChange?.('error', msg, null);
      throw new Error(msg);
    }

    const code = data.code;
    this.roomCode = code;

    const esUrl = `${APP_CONFIG.API_BASE_URL}/api/tv/${encodeURIComponent(code)}/events?role=host`;
    const es = new EventSource(esUrl);
    this.es = es;

    es.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as TvSyncPayload;
        if (msg.type === 'CONNECTED') {
          const alreadyConnected = Boolean(msg.data?.tvConnected);
          this.status = alreadyConnected ? 'connected' : 'waiting_tv';
          this.onStatusChange?.(
            this.status,
            alreadyConnected
              ? `TV conectada na sala ${code}!`
              : `Aguardando TV ou projetor digitar o código ${code}...`,
            code
          );
          return;
        }
        if (msg.type === 'TV_JOINED') {
          this.status = 'connected';
          this.onStatusChange?.('connected', `TV conectada na sala ${code}!`, code);
          this.emitEvent(msg);
          if (this.pendingVoiceStream) {
            void this.startVoiceStream(this.pendingVoiceStream);
          }
          return;
        }
        if (msg.type === 'TV_LEFT') {
          this.stopVoiceStream(false);
          this.status = 'waiting_tv';
          this.onStatusChange?.(
            'waiting_tv',
            `TV desconectou. Código ${code} continua pronto.`,
            code
          );
          this.emitEvent(msg);
          return;
        }
        if (msg.type === 'RTC_ANSWER' && this.pc && msg.data?.sdp) {
          const activePc = this.pc;
          await activePc.setRemoteDescription(
            new RTCSessionDescription({ type: 'answer', sdp: String(msg.data.sdp) })
          );
          this.remoteDescriptionSet = true;
          await this.drainPendingIceCandidates(activePc);
          return;
        }
        if (msg.type === 'RTC_ICE' && msg.data?.candidate) {
          const candidateInit = msg.data.candidate as RTCIceCandidateInit;
          if (!this.pc || !this.remoteDescriptionSet) {
            if (this.pendingIceCandidates.length < 64) {
              this.pendingIceCandidates.push(candidateInit);
            }
            return;
          }
          await this.pc.addIceCandidate(new RTCIceCandidate(candidateInit));
          return;
        }
        this.emitEvent(msg);
      } catch {
        // ignora eventos malformados
      }
    };

    es.onerror = () => {
      if (this.status !== 'disconnected') {
        this.onStatusChange?.(this.status, 'Reconectando sinalização com a TV...', this.roomCode);
      }
    };

    return code;
  }

  send(type: TvSyncPayload['type'], data: Record<string, unknown>) {
    if (!this.roomCode) return;
    if (CONNECTED_ONLY_TELEMETRY_TYPES.has(type) && this.status !== 'connected') {
      return;
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    fetch(`${APP_CONFIG.API_BASE_URL}/api/tv/${encodeURIComponent(this.roomCode)}/signal`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ from: 'host', type, data }),
    }).catch(() => {});
  }

  async startVoiceStream(stream: MediaStream): Promise<boolean> {
    this.pendingVoiceStream = stream;
    if (
      !this.roomCode ||
      this.status !== 'connected' ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      return false;
    }

    this.stopVoiceStream(false);
    this.pendingIceCandidates = [];
    this.remoteDescriptionSet = false;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    this.pc = pc;

    stream.getAudioTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.send('RTC_ICE', { candidate: ev.candidate.toJSON() });
      }
    };

    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: false });
      await pc.setLocalDescription(offer);
      this.send('RTC_OFFER', { sdp: offer.sdp, type: offer.type });
      return true;
    } catch {
      this.stopVoiceStream(false);
      return false;
    }
  }

  stopVoiceStream(clearPending = true) {
    if (clearPending) this.pendingVoiceStream = null;
    this.pendingIceCandidates = [];
    this.remoteDescriptionSet = false;
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // já fechado
      }
      this.pc = null;
      this.send('RTC_STOP', {});
    }
  }

  disconnect() {
    this.stopVoiceStream(true);
    if (this.es) {
      this.es.close();
      this.es = null;
    }
    this.roomCode = null;
    this.authToken = null;
    this.status = 'disconnected';
    this.onStatusChange?.('disconnected', undefined, null);
  }
}
