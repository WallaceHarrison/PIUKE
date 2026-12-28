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

function apiUrl(path: string): string {
  return `${APP_CONFIG.API_BASE_URL}${path}`;
}

export async function fetchBootstrapStatus(): Promise<BootstrapStatus> {
  const res = await fetch(apiUrl('/api/auth/bootstrap-status'));
  if (!res.ok) {
    throw new Error('Não foi possível conectar ao servidor do PiuKê.');
  }
  return await res.json();
}

export async function claimAdminAccount(password: string): Promise<UserSession> {
  const res = await fetch(apiUrl('/api/auth/claim-admin'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Falha ao definir a senha administrativa.');
  }
  return data;
}

export async function registerUser(
  username: string,
  email: string,
  password: string
): Promise<RegisterResult> {
  const res = await fetch(apiUrl('/api/auth/register'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível criar a conta.');
  }
  return data;
}

export async function verifyEmailCode(
  email: string,
  code: string
): Promise<UserSession> {
  const res = await fetch(apiUrl('/api/auth/verify-email'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Código inválido.');
  }
  return data;
}

export async function resendVerificationCode(
  email: string
): Promise<{ ok: boolean; deliveredByEmail?: boolean; previewCode?: string }> {
  const res = await fetch(apiUrl('/api/auth/resend-code'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Falha ao reenviar o código.');
  }
  return data;
}

export async function requestPasswordReset(
  email: string
): Promise<{ ok: boolean; deliveredByEmail?: boolean; previewCode?: string }> {
  const res = await fetch(apiUrl('/api/auth/forgot-password'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível solicitar a recuperação.');
  }
  return data;
}

export async function confirmPasswordReset(
  email: string,
  code: string,
  newPassword: string
): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/reset-password'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, newPassword }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível redefinir a senha.');
  }
}

export async function loginUser(
  identifier: string,
  password: string
): Promise<UserSession> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || 'Usuário ou senha inválidos.') as Error & {
      needsAdminClaim?: boolean;
      needsEmailVerification?: boolean;
      email?: string;
      previewCode?: string;
    };
    err.needsAdminClaim = Boolean(data.needsAdminClaim);
    err.needsEmailVerification = Boolean(data.needsEmailVerification);
    err.email = data.email;
    err.previewCode = data.previewCode;
    throw err;
  }
  return data;
}

export async function fetchCurrentUser(token: string): Promise<UserSession> {
  const res = await fetch(apiUrl('/api/auth/me'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Sessão expirada.');
  }
  return await res.json();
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
  const res = await fetch(apiUrl('/api/usage/consume'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ songKey }),
  });
  if (!res.ok) {
    throw new Error('Sessão expirada. Entre novamente.');
  }
  return await res.json();
}

export async function startPlanCheckout(
  token: string,
  planId: PlanId
): Promise<CheckoutStartResult> {
  const res = await fetch(apiUrl('/api/checkout/start'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ planId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível iniciar o pagamento.');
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
  const res = await fetch(apiUrl(`/api/pix/status/${encodeURIComponent(chargeId)}`), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Erro ao verificar status do pagamento.');
  }
  return await res.json();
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
  const res = await fetch(apiUrl('/api/pix/simulate-approve'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ planId, chargeId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível simular a aprovação.');
  }
  return data;
}

export async function fetchAdminOverview(token: string): Promise<AdminOverview> {
  const res = await fetch(apiUrl('/api/admin/overview'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Falha ao carregar o painel administrativo.');
  }
  return await res.json();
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
  const res = await fetch(apiUrl('/api/admin/settings'), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ freeTrialSongs, subscriptionPriceBrl, annualPriceBrl }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível atualizar as configurações.');
  }
  return data;
}

export async function updateUserPlanAsAdmin(
  token: string,
  username: string,
  action: 'activate' | 'activate_annual' | 'reset_trial' | 'expire'
): Promise<void> {
  const res = await fetch(
    apiUrl(`/api/admin/users/${encodeURIComponent(username)}/plan`),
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
    const data = await res.json();
    throw new Error(data.error || 'Erro ao atualizar conta.');
  }
}

export async function approveChargeAsAdmin(
  token: string,
  chargeId: string
): Promise<void> {
  const res = await fetch(
    apiUrl(`/api/admin/charges/${encodeURIComponent(chargeId)}/approve`),
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Erro ao aprovar cobrança.');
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
    return await res.json();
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
    const data = (await res.json()) as { comment?: string };
    if (data.comment) {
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
  const res = await fetch(apiUrl(`/api/youtube/search?${params.toString()}`), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Falha ao buscar músicas no YouTube.');
  }
  return data;
}

export async function resolveYouTubeUrl(
  token: string,
  urlOrId: string
): Promise<YouTubeSearchResult> {
  const res = await fetch(apiUrl('/api/youtube/resolve'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ urlOrId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível carregar este link do YouTube.');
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
  const res = await fetch(apiUrl('/api/ai/generate-lyrics'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    lrc?: string;
    source?: 'gemini';
    error?: string;
  };
  if (!res.ok || !data.lrc) {
    throw new Error(
      data.error || 'Não foi possível gerar a letra sincronizada com IA agora.'
    );
  }
  return { lrc: data.lrc, source: 'gemini' };
}


