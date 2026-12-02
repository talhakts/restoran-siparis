import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.adisyonpos.app',
  appName: 'AdisyonPOS',
  webDir: 'dist',
  server: {
    // LAN üzerindeki kasa sunucusuna HTTP/WS bağlantısı ve WebView içi canlı yönlendirme
    androidScheme: 'http',
    cleartext: true,
    allowNavigation: ['*'],
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
