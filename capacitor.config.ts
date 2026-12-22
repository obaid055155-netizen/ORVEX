// Capacitor configuration for ORVEX Android smartphone APK / AAB
// Build workflow (on a machine with JDK 17+ & Android Studio / Android SDK):
//   npm run build
//   npm install @capacitor/core @capacitor/cli @capacitor/android
//   npx cap add android
//   npx cap sync android
//   cd android && ./gradlew assembleRelease bundleRelease

const config = {
  appId: 'com.orvex.erp',
  appName: 'ORVEX | أورفكس',
  webDir: 'dist',
  bundledWebRuntime: false,
  backgroundColor: '#ECF6F5',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    backgroundColor: '#ECF6F5',
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#ECF6F5',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#F1F6F4',
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
