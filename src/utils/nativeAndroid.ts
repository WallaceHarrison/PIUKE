import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function configureNativeStatusBar(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    await StatusBar.setStyle({ style: Style.Light });
    await StatusBar.setBackgroundColor({ color: '#F4F7FA' });
  } catch {
    // Ignored when StatusBar plugin is unavailable on older Android APIs
  }
}

export function triggerTactileFeedback(level: 'light' | 'medium' = 'light'): void {
  if (Capacitor.isNativePlatform()) {
    Haptics.impact({
      style: level === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
    }).catch(() => {});
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(level === 'medium' ? 18 : 10);
    } catch {
      // Ignore unsupported vibration
    }
  }
}
