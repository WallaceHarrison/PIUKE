export type StageBurstKind = 'tap' | 'mascot' | 'solo' | 'party' | 'land' | 'spontaneous';

export interface StageBurstEvent {
  x: number;
  y: number;
  kind: StageBurstKind;
  intensity?: number;
}

export interface StageTouchEvent {
  x: number;
  y: number;
  isDoubleTap: boolean;
}

export interface StageCardBounds {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface StageBridge {
  // Posição ao vivo do mascote (atualizada a 60fps pelo LivingMascotLayer)
  mascotX: number;
  mascotY: number;
  mascotVx: number;
  mascotVy: number;
  mascotDragging: boolean;
  mascotSoloUntil: number;
  mascotReady: boolean;

  // Ponteiro / paralaxe compartilhados
  pointerX: number;
  pointerY: number;
  pointerActive: boolean;
  lastInteractionAt: number;

  // Modo Festa / Drop de Show e flash cinematográfico de abertura
  partyDropUntil: number;
  revealFlashStart: number;

  // Limites em tempo real do card de login (borda superior = chão do palco)
  cardBounds: StageCardBounds | null;

  // Callbacks diretos (sem re-render React)
  emitBurst: (event: StageBurstEvent) => void;
  notifyStageTouch: (event: StageTouchEvent) => void;
  triggerPartyDrop: (originX?: number, originY?: number) => void;
  triggerRevealFlash: () => void;

  // Registro de listeners internos (Canvas e Mascot)
  _onBurst: ((event: StageBurstEvent) => void) | null;
  _onStageTouch: ((event: StageTouchEvent) => void) | null;
  _onPartyDrop: ((originX?: number, originY?: number) => void) | null;
}

export function createStageBridge(): StageBridge {
  const bridge: StageBridge = {
    mascotX: 0,
    mascotY: 0,
    mascotVx: 0,
    mascotVy: 0,
    mascotDragging: false,
    mascotSoloUntil: 0,
    mascotReady: false,

    pointerX: 0.5,
    pointerY: 0.4,
    pointerActive: false,
    lastInteractionAt: 0,

    partyDropUntil: 0,
    revealFlashStart: 0,

    cardBounds: null,

    _onBurst: null,
    _onStageTouch: null,
    _onPartyDrop: null,

    emitBurst(event) {
      bridge._onBurst?.(event);
    },
    notifyStageTouch(event) {
      bridge._onStageTouch?.(event);
    },
    triggerPartyDrop(originX, originY) {
      bridge.partyDropUntil = performance.now() + 3500;
      bridge._onPartyDrop?.(originX, originY);
    },
    triggerRevealFlash() {
      bridge.revealFlashStart = performance.now();
    },
  };

  return bridge;
}

export const MASCOT_TRANSPARENT_PNG = '/assets/aistudio/1798388455514_1fa36e89.png';
