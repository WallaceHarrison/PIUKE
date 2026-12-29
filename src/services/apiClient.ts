import { APP_CONFIG } from '../config/piukeConfig';
import { ScoreBreakdown } from '../utils/yinPitch';
import { fallbackCleanFilename } from '../utils/lrclib';

export type PlanId = 'monthly_pix' | 'annual_card';

export interface UserSession {
  username: string;
  email: string;
  emailVerified?: boolean;
  role: 'admin' | 'user';
  planStatus: 'admin' | 'trial' | 'active' | 'expired';
  planType?: 'monthly' | 'annual' | null;
  trialSongsRemaining: number;
  validUntil?: string | null;
  token: string;
}

export interface BootstrapStatus {
  adminUsername: string;
  adminNeedsClaim: boolean;
  freeTrialSongs: number;
  subscriptionPriceBrl: number;
  annualPriceBrl: number;
  annualMonthlyBrl: number;
  pixTestMode: boolean;
  emailPreviewMode: boolean;
}

export interface RegisterResult {
  ok: boolean;
  email: string;
  username: string;
  requiresVerification: boolean;
  deliveredByEmail: boolean;
  previewCode?: string;
}

export interface CheckoutStartResult {
  mode: 'hosted_checkout' | 'direct_pix';
  planId: PlanId;
  durationDays: number;
  amountBrl: number;
  checkoutUrl?: string;
  chargeId?: string;
  pixCopyPaste?: string;
  qrCodeDataUrl?: string;
  status?: 'pending' | 'paid';
  testMode?: boolean;
}

export interface AdminOverview {
  settings: {
    freeTrialSongs: number;
    subscriptionPriceBrl: number;
    annualPriceBrl: number;
  };
  pixTestMode: boolean;
  users: Array<{
    username: string;
    email: string;
    emailVerified: boolean;
    role: 'admin' | 'user';
    planStatus: UserSession['planStatus'];
    planType?: 'monthly' | 'annual' | null;
    trialSongsRemaining: number;
    validUntil: string | null;
    createdAt: string;
  }>;
  charges: Array<{
    chargeId: string;
    username: string;
    planId?: PlanId;
    amountBrl: number;
    status: 'pending' | 'paid';
    createdAt: string;
    paidAt?: string;
  }>;
}

export const SAVED_SESSION_STORAGE_KEY = 'piuke_saved_session_v1';

export function loadSavedSession(): UserSession | null {
  try {
    const raw = localStorage.getItem(SAVED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserSession>;
    if (
      typeof parsed.username === 'string' &&
      parsed.username.trim().length > 0 &&
      typeof parsed.token === 'string' &&
      parsed.token.trim().length > 0 &&
      (parsed.role === 'admin' || parsed.role === 'user')
    ) {
      return {
        username: parsed.username,
        email: typeof parsed.email === 'string' ? parsed.email : `${parsed.username}@piuke.app`,
        emailVerified: parsed.emailVerified ?? true,
        role: parsed.role,
        planStatus: parsed.planStatus ?? (parsed.role === 'admin' ? 'admin' : 'trial'),
        planType: parsed.planType ?? null,
        trialSongsRemaining:
          typeof parsed.trialSongsRemaining === 'number' && Number.isFinite(parsed.trialSongsRemaining)
            ? parsed.trialSongsRemaining
            : parsed.role === 'admin'
              ? 999999
              : 0,
        validUntil: parsed.validUntil ?? null,
        token: parsed.token,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: UserSession): void {
  try {
    localStorage.setItem(SAVED_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignora quota do localStorage
  }
}

export function clearSavedSession(): void {
  try {
    localStorage.removeItem(SAVED_SESSION_STORAGE_KEY);
  } catch {
    // ignora erro de storage
  }
}

export interface ApiHttpError extends Error {
  status?: number;
  isTransient?: boolean;
  needsAdminClaim?: boolean;
  needsEmailVerification?: boolean;
  email?: string;
  previewCode?: string;
}

const SERVER_WAKING_MSG =
  'Acordando o servidor do PiuKê, aguarde alguns segundos e tente novamente...';

function createApiError(
  message: string,
  status?: number,
  isTransient = false
): ApiHttpError {
  const err = new Error(message) as ApiHttpError;
  err.status = status;
  err.isTransient = isTransient;
  return err;
}

function apiUrl(path: string): string {
  return `${APP_CONFIG.API_BASE_URL}${path}`;
}

function isRenderWakeStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/**
 * Lê JSON com segurança sem nunca quebrar com `Unexpected token '<'` quando o Render
 * retorna HTML temporário durante cold start / hibernação.
 */
async function safeJson<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return null;
    }
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

/**
 * Executa fetch com 1 retry automático em erros temporários de rede ou HTTP 502/503/504
 * (hibernação do Render gratuito).
 */
async function fetchWithRenderRetry(
  path: string,
  init?: RequestInit,
  options?: { retries?: number; retryDelayMs?: number }
): Promise<Response> {
  const maxRetries = options?.retries ?? 1;
  const retryDelayMs = options?.retryDelayMs ?? 3200;
  let lastNetworkErr: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(apiUrl(path), init);
      if (isRenderWakeStatus(res.status) && attempt < maxRetries) {
        await new Promise((r) => window.setTimeout(r, retryDelayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastNetworkErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => window.setTimeout(r, retryDelayMs));
        continue;
      }
    }
  }

  void lastNetworkErr;
  throw createApiError(SERVER_WAKING_MSG, 0, true);
}

/**
 * Ping silencioso ao abrir o app para ir acordando o servidor Render em segundo plano.
 */
export async function pingServerHealth(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl('/api/health'));
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchBootstrapStatus(): Promise<BootstrapStatus> {
  const res = await fetchWithRenderRetry('/api/auth/bootstrap-status');
  const data = await safeJson<BootstrapStatus & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível conectar ao servidor do PiuKê.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function claimAdminAccount(password: string): Promise<UserSession> {
  const res = await fetchWithRenderRetry('/api/auth/claim-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await safeJson<UserSession & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Falha ao definir a senha administrativa.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function registerUser(
  username: string,
  email: string,
  password: string
): Promise<RegisterResult> {
  const res = await fetchWithRenderRetry('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });
  const data = await safeJson<RegisterResult & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível criar a conta.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function verifyEmailCode(
  email: string,
  code: string
): Promise<UserSession> {
  const res = await fetchWithRenderRetry('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  const data = await safeJson<UserSession & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status) ? SERVER_WAKING_MSG : data?.error || 'Código inválido.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function resendVerificationCode(
  email: string
): Promise<{ ok: boolean; deliveredByEmail?: boolean; previewCode?: string }> {
  const res = await fetchWithRenderRetry('/api/auth/resend-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await safeJson<{
    ok: boolean;
    deliveredByEmail?: boolean;
    previewCode?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Falha ao reenviar o código.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function requestPasswordReset(
  email: string
): Promise<{ ok: boolean; deliveredByEmail?: boolean; previewCode?: string }> {
  const res = await fetchWithRenderRetry('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await safeJson<{
    ok: boolean;
    deliveredByEmail?: boolean;
    previewCode?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível solicitar a recuperação.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function confirmPasswordReset(
  email: string,
  code: string,
  newPassword: string
): Promise<void> {
  const res = await fetchWithRenderRetry('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, newPassword }),
  });
  const data = await safeJson<{ ok?: boolean; error?: string }>(res);
  if (!res.ok) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível redefinir a senha.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
}

export async function loginUser(
  identifier: string,
  password: string
): Promise<UserSession> {
  const res = await fetchWithRenderRetry('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const data = await safeJson<
    UserSession & {
      error?: string;
      needsAdminClaim?: boolean;
      needsEmailVerification?: boolean;
      email?: string;
      previewCode?: string;
    }
  >(res);

  if (!res.ok || !data) {
    const err = createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Usuário ou senha inválidos.',
      res.status,
      isRenderWakeStatus(res.status)
    );
    err.needsAdminClaim = Boolean(data?.needsAdminClaim);
    err.needsEmailVerification = Boolean(data?.needsEmailVerification);
    err.email = data?.email;
    err.previewCode = data?.previewCode;
    throw err;
  }
  return data;
}

export async function fetchCurrentUser(token: string): Promise<UserSession> {
  const res = await fetchWithRenderRetry(
    '/api/auth/me',
    { headers: { Authorization: `Bearer ${token}` } },
    { retries: 1, retryDelayMs: 3500 }
  );
  const data = await safeJson<UserSession & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      res.status === 401
        ? data?.error || 'Sessão encerrada. Faça login novamente.'
        : SERVER_WAKING_MSG,
      res.status,
      res.status !== 401
    );
  }
  return data;
}

export async function logoutUser(token: string): Promise<void> {
  try {
    await fetch(apiUrl('/api/auth/logout'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Ignora falha de rede ao encerrar sessão local
  }
}

export async function consumeSongCredit(
  token: string,
  songKey?: string
): Promise<{
  allowed: boolean;
  replayedFree?: boolean;
  trialSongsRemaining: number;
  planStatus: UserSession['planStatus'];
}> {
  const res = await fetchWithRenderRetry('/api/usage/consume', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ songKey }),
  });
  const data = await safeJson<{
    allowed: boolean;
    replayedFree?: boolean;
    trialSongsRemaining: number;
    planStatus: UserSession['planStatus'];
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      res.status === 401
        ? data?.error || 'Sessão encerrada. Entre novamente.'
        : isRenderWakeStatus(res.status)
          ? SERVER_WAKING_MSG
          : data?.error || 'Não foi possível validar créditos agora.',
      res.status,
      res.status !== 401
    );
  }
  return data;
}

export async function startPlanCheckout(
  token: string,
  planId: PlanId
): Promise<CheckoutStartResult> {
  const res = await fetchWithRenderRetry('/api/checkout/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ planId }),
  });
  const data = await safeJson<CheckoutStartResult & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível iniciar o pagamento.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function checkPixStatus(
  token: string,
  chargeId: string
): Promise<{
  status: 'pending' | 'paid';
  planStatus: UserSession['planStatus'];
  planType?: 'monthly' | 'annual' | null;
  validUntil?: string | null;
}> {
  const res = await fetchWithRenderRetry(
    `/api/pix/status/${encodeURIComponent(chargeId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await safeJson<{
    status: 'pending' | 'paid';
    planStatus: UserSession['planStatus'];
    planType?: 'monthly' | 'annual' | null;
    validUntil?: string | null;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Erro ao verificar status do pagamento.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function simulatePlanApproval(
  token: string,
  planId: PlanId,
  chargeId?: string
): Promise<{
  status: 'paid';
  planStatus: UserSession['planStatus'];
  planType?: 'monthly' | 'annual' | null;
  validUntil?: string | null;
}> {
  const res = await fetchWithRenderRetry('/api/pix/simulate-approve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ planId, chargeId }),
  });
  const data = await safeJson<{
    status: 'paid';
    planStatus: UserSession['planStatus'];
    planType?: 'monthly' | 'annual' | null;
    validUntil?: string | null;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível simular a aprovação.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function fetchAdminOverview(token: string): Promise<AdminOverview> {
  const res = await fetchWithRenderRetry('/api/admin/overview', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await safeJson<AdminOverview & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Falha ao carregar o painel administrativo.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function updateAdminSettings(
  token: string,
  freeTrialSongs: number,
  subscriptionPriceBrl: number,
  annualPriceBrl?: number
): Promise<{
  settings: {
    freeTrialSongs: number;
    subscriptionPriceBrl: number;
    annualPriceBrl: number;
  };
}> {
  const res = await fetchWithRenderRetry('/api/admin/settings', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ freeTrialSongs, subscriptionPriceBrl, annualPriceBrl }),
  });
  const data = await safeJson<{
    settings: {
      freeTrialSongs: number;
      subscriptionPriceBrl: number;
      annualPriceBrl: number;
    };
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível atualizar as configurações.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function updateUserPlanAsAdmin(
  token: string,
  username: string,
  action: 'activate' | 'activate_annual' | 'reset_trial' | 'expire'
): Promise<void> {
  const res = await fetchWithRenderRetry(
    `/api/admin/users/${encodeURIComponent(username)}/plan`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action }),
    }
  );
  if (!res.ok) {
    const data = await safeJson<{ error?: string }>(res);
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Erro ao atualizar conta.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
}

export async function approveChargeAsAdmin(
  token: string,
  chargeId: string
): Promise<void> {
  const res = await fetchWithRenderRetry(
    `/api/admin/charges/${encodeURIComponent(chargeId)}/approve`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const data = await safeJson<{ error?: string }>(res);
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Erro ao aprovar cobrança.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
}

export async function cleanSongMetadataWithGemini(
  token: string,
  rawFilename: string
): Promise<{ artist: string; title: string }> {
  try {
    const res = await fetch(apiUrl('/api/ai/clean-title'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ filename: rawFilename }),
    });
    if (!res.ok) throw new Error('fallback');
    const data = await safeJson<{ artist: string; title: string }>(res);
    if (!data) throw new Error('fallback');
    return data;
  } catch {
    return fallbackCleanFilename(rawFilename);
  }
}

export async function getGeminiJudgeFeedback(
  token: string,
  songTitle: string,
  score: ScoreBreakdown,
  offlineFallback: string
): Promise<{ comment: string; source: 'gemini' | 'offline' }> {
  try {
    const res = await fetch(apiUrl('/api/ai/judge'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ songTitle, ...score }),
    });
    if (!res.ok) throw new Error('fallback');
    const data = await safeJson<{ comment?: string }>(res);
    if (data?.comment) {
      return { comment: data.comment, source: 'gemini' };
    }
    return { comment: offlineFallback, source: 'offline' };
  } catch {
    return { comment: offlineFallback, source: 'offline' };
  }
}

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  channel: string;
  durationText: string;
  durationSec: number;
  thumbnail: string;
}

export async function searchYouTubeSongs(
  token: string,
  query: string,
  karaokeOnly = true
): Promise<{ results: YouTubeSearchResult[]; queryUsed: string; directLink: boolean }> {
  const params = new URLSearchParams({
    q: query,
    karaokeOnly: karaokeOnly ? 'true' : 'false',
  });
  const res = await fetchWithRenderRetry(`/api/youtube/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await safeJson<{
    results: YouTubeSearchResult[];
    queryUsed: string;
    directLink: boolean;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Falha ao buscar músicas no YouTube.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function resolveYouTubeUrl(
  token: string,
  urlOrId: string
): Promise<YouTubeSearchResult> {
  const res = await fetchWithRenderRetry('/api/youtube/resolve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ urlOrId }),
  });
  const data = await safeJson<YouTubeSearchResult & { error?: string }>(res);
  if (!res.ok || !data) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível carregar este link do YouTube.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export interface GenerateLyricsPayload {
  title?: string;
  artist?: string;
  durationSec?: number;
  plainLyrics?: string;
  customPrompt?: string;
  audioBase64?: string;
  mimeType?: string;
}

export async function generateLyricsWithGemini(
  token: string,
  payload: GenerateLyricsPayload
): Promise<{ lrc: string; source: 'gemini' }> {
  const res = await fetchWithRenderRetry('/api/ai/generate-lyrics', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await safeJson<{
    lrc?: string;
    source?: 'gemini';
    error?: string;
  }>(res);
  if (!res.ok || !data?.lrc) {
    // 503 com JSON { error } é falta de GEMINI_API_KEY; 503 sem JSON é Render acordando
    const isRenderHtml503 = isRenderWakeStatus(res.status) && !data?.error;
    throw createApiError(
      isRenderHtml503
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível gerar a letra sincronizada com IA agora.',
      res.status,
      isRenderHtml503
    );
  }
  return { lrc: data.lrc, source: 'gemini' };
}

export interface PreparedCloudStems {
  trackId: string;
  instrumentalUrl: string;
  vocalsUrl: string;
  cached: boolean;
  expiresAt: string;
}

export async function prepareCloudStems(
  token: string,
  payload: { trackId: string; audioUrl?: string; durationSec?: number }
): Promise<PreparedCloudStems> {
  const res = await fetchWithRenderRetry('/api/karaoke/prepare', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await safeJson<PreparedCloudStems & { error?: string }>(res);
  if (!res.ok || !data?.instrumentalUrl) {
    const isRenderHtml503 = isRenderWakeStatus(res.status) && !data?.error;
    throw createApiError(
      isRenderHtml503
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível preparar o instrumental em nuvem agora.',
      res.status,
      isRenderHtml503
    );
  }
  return data;
}

export interface PartyQueueItemDto {
  id: string;
  singerName: string;
  title: string;
  artist: string;
  youtubeVideoId?: string;
  thumbnail?: string;
  durationSec?: number;
  addedAt: string;
}

export interface PartySessionDto {
  sessionId: string;
  hostUsername: string;
  queue: PartyQueueItemDto[];
}

export async function createPartySession(token: string): Promise<PartySessionDto> {
  const res = await fetchWithRenderRetry('/api/party/create', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await safeJson<PartySessionDto & { error?: string }>(res);
  if (!res.ok || !data?.sessionId) {
    throw createApiError(
      isRenderWakeStatus(res.status)
        ? SERVER_WAKING_MSG
        : data?.error || 'Não foi possível abrir a sala de festa por QR Code.',
      res.status,
      isRenderWakeStatus(res.status)
    );
  }
  return data;
}

export async function fetchPartyQueue(sessionId: string): Promise<PartySessionDto | null> {
  try {
    const res = await fetch(apiUrl(`/api/party/${encodeURIComponent(sessionId)}/queue`));
    if (!res.ok) return null;
    return await safeJson<PartySessionDto>(res);
  } catch {
    return null;
  }
}

export async function removePartyQueueItem(
  token: string,
  sessionId: string,
  itemId: string
): Promise<void> {
  try {
    await fetch(
      apiUrl(`/api/party/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`),
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
  } catch {
    // ignora falha transitória
  }
}

export interface YouTubeSyncedCaptionLine {
  timeSec: number;
  endTimeSec?: number;
  text: string;
  words?: Array<{ text: string; startSec: number; endSec: number }>;
}

export interface YouTubeSyncedCaptionsResponse {
  found: boolean;
  source?: string;
  lines?: YouTubeSyncedCaptionLine[];
  plainText?: string;
  polished?: boolean;
  reason?: string;
}

export async function fetchYouTubeSyncedCaptions(
  token: string,
  payload: { videoId: string; title?: string; artist?: string; plainLyrics?: string }
): Promise<YouTubeSyncedCaptionsResponse> {
  try {
    const res = await fetchWithRenderRetry('/api/youtube/captions-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await safeJson<YouTubeSyncedCaptionsResponse>(res);
    return res.ok && data ? data : { found: false };
  } catch {
    return { found: false };
  }
}
