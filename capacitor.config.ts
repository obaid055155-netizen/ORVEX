// Capacitor configuration for wrapping the built ORVEX web app into Android APK / AAB
// Build workflow:
//   npm run build
//   npx cap add android
//   npx cap sync android
//   npx cap open android  (then Build > Generate Signed Bundle / APK)

const config = {
  appId: 'com.orvex.erp',
  appName: 'ORVEX | أورفكس',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
