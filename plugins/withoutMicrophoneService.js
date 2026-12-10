// expo-audio ships a recording service declared as a "microphone" foreground service. Runts never records audio
// (RECORD_AUDIO is already blocked), but the service entry stays in the merged manifest, and Play Console would then ask
// for a foreground-service declaration for the "microphone" type. Remove the entry so only media playback is declared.
const { withAndroidManifest } = require('@expo/config-plugins');

const SERVICE = 'expo.modules.audio.service.AudioRecordingService';

module.exports = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] ?? 'http://schemas.android.com/tools';
    const app = manifest.application?.[0];
    if (!app) return cfg;
    app.service = app.service ?? [];
    if (!app.service.some((s) => s.$['android:name'] === SERVICE)) {
      app.service.push({ $: { 'android:name': SERVICE, 'tools:node': 'remove' } });
    }
    return cfg;
  });
