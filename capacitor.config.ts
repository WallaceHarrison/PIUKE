import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.piuke.karaoke',
  appName: 'PiuKê',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F4F7FA',
    },
  },
  android: {
    backgroundColor: '#F4F7FA',
    allowMixedContent: false,
    webContentsDebuggingEnabled: true,
    captureInput: true,
  },
};

export default config;
