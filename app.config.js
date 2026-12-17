const APP_ENV = process.env.APP_ENV ?? 'development';

const envConfig = {
  development: {
    name:           'Runts-Dev',
    androidPackage: 'com.runtsapp.myapp.dev',
    iosBundleId:    'com.runtsapp.myapp.dev',
    icon:           './assets/images/icon.png',
    scheme:         'runts-dev',
    carPlay:        false, // CarPlay Audio must be ticked for this bundle ID in Apple's portal before this can be true
  },
  staging: {
    name:           'Runts-Stg',
    androidPackage: 'com.runtsapp.myapp.staging',
    iosBundleId:    'com.runtsapp.myapp.staging',
    icon:           './assets/images/icon.png',
    scheme:         'runts-staging',
    carPlay:        false,
  },
  production: {
    name:           'Runts',
    androidPackage: 'com.runtsapp.myapp',
    iosBundleId:    'com.runtsapp.myapp',
    icon:           './assets/images/icon.png',
    scheme:         'runts',
    carPlay:        true,
  },
};

const env = envConfig[APP_ENV] ?? envConfig.development;

export default ({ config }) => ({
  ...config,
  name: env.name,
  scheme: env.scheme,

  ios: {
    ...config.ios,
    bundleIdentifier: env.iosBundleId,
    // Native Sign in with Apple.
    usesAppleSignIn: true,
    infoPlist: {
      ...(config.ios?.infoPlist ?? {}),
      // Keeps audio playing when the screen locks or the app is in the background.
      UIBackgroundModes: ['audio'],
      // The app only uses standard HTTPS encryption, so App Store Connect should not ask on every build.
      ITSAppUsesNonExemptEncryption: false,
    },
    googleServicesFile: './GoogleService-Info.plist', 
    // Universal Links — iOS intercepts tinkermedia.net/runts/* before opening browser
    associatedDomains: ['applinks:runts.app', 'applinks:www.runts.app', 'applinks:tinkermedia.net', 'applinks:www.tinkermedia.net'], 
  },

  android: {
    ...config.android,
    package: env.androidPackage,
    // The image picker adds microphone access by default; the app never records audio. The other three are Expo
    // defaults the app does not use (downloads live in the app's own folder, and nothing draws over other apps), and
    // Play reviews each of them.
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    googleServicesFile: './google-services.json', 
    predictiveBackGestureEnabled: false,
    intentFilters: [
      {
        action:     'VIEW',
        autoVerify: true,
        data: [
          {
            scheme:     'https',
            host: 'www.tinkermedia.net',
            pathPrefix: '/runts',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
      {
        action:     'VIEW',
        autoVerify: true,
        data: [
          { scheme: 'https', host: 'runts.app', pathPrefix: '/story' },
          { scheme: 'https', host: 'www.runts.app', pathPrefix: '/story' },
          { scheme: 'https', host: 'runts.app', pathPrefix: '/author' },
          { scheme: 'https', host: 'www.runts.app', pathPrefix: '/author' },
          { scheme: 'https', host: 'runts.app', pathPrefix: '/narrator' },
          { scheme: 'https', host: 'www.runts.app', pathPrefix: '/narrator' },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },

  // Spread plugins from app.json first, then add build-time plugins
plugins: [
    ...(config.plugins ?? []),
    '@sentry/react-native/expo',
    'expo-asset', // peer of expo-audio; SDK 58 wants it as a native plugin
    [
        'expo-splash-screen', // SDK 58 removed the top-level `splash` key; the same settings now live here
        {
            image: './assets/images/splash.png',
            resizeMode: 'contain',
            backgroundColor: '#000000',
        },
    ],
    './plugins/withAndroidAuto', // lists the app in Android Auto
    ['./plugins/withCarPlay', { enabled: env.carPlay || process.env.CARPLAY === '1' }], // lists the app in Apple CarPlay (iOS only; per bundle ID). CARPLAY=1 forces it on for a local simulator test
    './plugins/withLargeScreenOptOut', // keeps the portrait phone layout on Android 16 tablets and foldables
    './plugins/withOptionalFeatures', // portrait and wifi are optional so Play does not hide the app from devices
    './plugins/withoutMicrophoneService', // drops expo-audio's unused microphone foreground service (Play would ask to declare it)
    [
        'expo-build-properties',
        {
            ios: { deploymentTarget: '16.4' },
        },
    ],
    [
        'expo-notifications',
        {
            icon: './assets/images/icon72w.png',
            color: '#000000',
        },
    ],
],

  extra: {
    eas: {
      projectId: 'e36ad826-5ed4-43b4-a440-e0b4590e6c63',
    },
    APP_ENV,
    // Optional override for the mature-content section (see src/lib/matureContent.ts): production is off by default.
    MATURE_CONTENT:  process.env.MATURE_CONTENT,
    sentryDsn:       process.env.SENTRY_DSN,
    rudderWriteKey:  process.env.EXPO_PUBLIC_RUDDER_WRITE_KEY,
    rudderDataPlane: process.env.EXPO_PUBLIC_RUDDER_DATA_PLANE,
    rcIosKey:        process.env.EXPO_PUBLIC_RC_IOS_KEY,      
    rcAndroidKey:    process.env.EXPO_PUBLIC_RC_ANDROID_KEY,  
  },
});