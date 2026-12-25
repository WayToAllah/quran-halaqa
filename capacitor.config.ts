import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.waytoallah.quranhalaqa',
  appName: 'متابعة حفظ القرآن',
  webDir: 'dist-android',
  backgroundColor: '#FAF7F0',
  server: { errorPath: 'android-error.html' },
  plugins: {
    SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'auto', style: 'LIGHT' },
  },
  android: {
    minWebViewVersion: 111,
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  loggingBehavior: 'none',
};

export default config;
