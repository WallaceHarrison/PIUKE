import { Capacitor } from '@capacitor/core';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type ReactionId =
  | 'caindo_duro'
  | 'assobiando'
  | 'correndo_escondendo'
  | 'andando_tonto'
  | 'rindo'
  | 'aplaudindo';

export interface ReactionAsset {
  id: ReactionId;
  minScore: number;
  maxScore: number;
  title: string;
  gifPath: string;
  fallbackArtPath: string;
  animationClass: string;
  accentHex: string;
  offlineFallbackComment: string;
}

const DEFAULT_HOSTED_API_URL =
  'https://ais-pre-ycgnrvgquiahpeanacbblb-817899216919.us-west2.run.app';

function resolveApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  try {
    if (Capacitor.isNativePlatform()) {
      return DEFAULT_HOSTED_API_URL;
    }
  } catch {
    // ignore outside Capacitor
  }
  return '';
}

export const APP_CONFIG = {
  APP_NAME: 'PiuKê',
  LOGO_PATH: '/logo-piuke.png',
  FALLBACK_LOGO_PATH: '/assets/aistudio/1798400774292_98c873e8.png',
  INTRO_VIDEO_PATH: '/assets/aistudio/gemini_generated_video_2cbbb23c_2a970888.mp4',
  FREE_TRIAL_SONGS: 5, // Configurável entre 2 e 5 músicas grátis
  SUBSCRIPTION_PRICE_BRL: 50.0,
  CHUNK_DURATION_SEC: 15,
  LOCAL_CACHE_LIMIT: 10,
  // Usa a mesma origem no navegador/PWA e a URL hospedada por padrão no APK nativo Android
  API_BASE_URL: resolveApiBaseUrl(),
  ONNX_MODEL_URL:
    import.meta.env.VITE_ONNX_MODEL_URL || '/models/vocal_2stem_quant.onnx',
};

export const DIFFICULTY_LABELS: Record<Difficulty, { label: string; hint: string }> = {
  easy: { label: 'Fácil', hint: '±1,5 semitom' },
  medium: { label: 'Médio', hint: '±0,9 semitom' },
  hard: { label: 'Difícil', hint: '±0,45 semitom' },
};

export const DIFFICULTY_TOLERANCE_SEMITONES: Record<Difficulty, number> = {
  easy: 1.5,
  medium: 0.9,
  hard: 0.45,
};

export const PIUKE_REACTIONS: ReactionAsset[] = [
  {
    id: 'caindo_duro',
    minScore: 0,
    maxScore: 64,
    title: 'Caindo duro de costas!',
    gifPath: '/assets/aistudio/1798388356663_e9a293d7.gif',
    fallbackArtPath: '/src/assets/images/piuke_caindo_duro_1798388246097.jpg',
    animationClass: 'piuke-anim-faint',
    accentHex: '#FF5E5B',
    offlineFallbackComment:
      'O PiuKê não aguentou e caiu duro de costas! Respira fundo, bebe uma água e tenta de novo!',
  },
  {
    id: 'assobiando',
    minScore: 65,
    maxScore: 74,
    title: 'Assobiando e saindo de fininho...',
    gifPath: '/assets/aistudio/1798388337013_53bcebe1.gif',
    fallbackArtPath: '/src/assets/images/piuke_assobiando_1798388246965.jpg',
    animationClass: 'piuke-anim-whistle',
    accentHex: '#FF5E5B',
    offlineFallbackComment:
      'O PiuKê saiu de fininho assobiando... mas já dá para sentir o ritmo esquentando!',
  },
  {
    id: 'correndo_escondendo',
    minScore: 75,
    maxScore: 84,
    title: 'Correndo e se escondendo!',
    gifPath: '/assets/aistudio/1798388340073_de448116.gif',
    fallbackArtPath: '/src/assets/images/piuke_correndo_escondendo_1798388247619.jpg',
    animationClass: 'piuke-anim-scurry',
    accentHex: '#22D3EE',
    offlineFallbackComment:
      'Quase lá! Alguns agudos assustaram o PiuKê, mas você segurou bem a música.',
  },
  {
    id: 'andando_tonto',
    minScore: 85,
    maxScore: 90,
    title: 'Andando tonto no palco!',
    gifPath: '/assets/aistudio/1798388342972_c1a4515b.gif',
    fallbackArtPath: '/src/assets/images/piuke_andando_tonto_1798388247800.jpg',
    animationClass: 'piuke-anim-wobble',
    accentHex: '#22D3EE',
    offlineFallbackComment:
      'Boa cantoria! O PiuKê só deu uma cambaleada de leve, mas o show foi ótimo.',
  },
  {
    id: 'rindo',
    minScore: 91,
    maxScore: 97,
    title: 'Rindo e se divertindo!',
    gifPath: '/assets/aistudio/1798388343606_a6b4a193.gif',
    fallbackArtPath: '/src/assets/images/piuke_rindo_1798388250049.jpg',
    animationClass: 'piuke-anim-laugh',
    accentHex: '#00C2D1',
    offlineFallbackComment:
      'O PiuKê se divertiu demais! Afinação firme e aplausos da plateia.',
  },
  {
    id: 'aplaudindo',
    minScore: 98,
    maxScore: 100,
    title: 'Ovacionado no palco!',
    gifPath: '/assets/aistudio/1798388344688_026dac04.gif',
    fallbackArtPath: '/src/assets/images/piuke_aplaudindo_1798388247213.jpg',
    animationClass: 'piuke-anim-clap',
    accentHex: '#FFD02C',
    offlineFallbackComment:
      'Palmas e gritos da plateia! O PiuKê pulou de alegria com essa apresentação nota máxima!',
  },
];

export function getReactionForScore(score: number): ReactionAsset {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return (
    PIUKE_REACTIONS.find((r) => clamped >= r.minScore && clamped <= r.maxScore) ||
    PIUKE_REACTIONS[0]
  );
}
