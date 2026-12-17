// Lists Runts in Apple CarPlay as an audio app.
// The player library (@rntp/player) already provides the CarPlay screen (RNTPCarPlaySceneDelegate) and CarPlay
// reads the same browse tree as Android Auto. CarPlay needs two things in the iOS project:
//  1. the CarPlay audio entitlement (Apple granted it to this account; the App ID must have "CarPlay Audio App" ticked);
//  2. a CarPlay scene in the Info.plist scene manifest, next to the phone scene.
// Since Expo SDK 58 Expo itself generates the phone's SceneDelegate (it creates the window and starts React Native),
// so this plugin no longer writes a delegate or edits the generated app delegate. It only ADDS to the manifest Expo wrote.
// iOS only; Android is untouched.
const { withInfoPlist, withEntitlementsPlist } = require('@expo/config-plugins');

const PHONE_SCENE = {
  UISceneConfigurationName: 'Default Configuration',
  UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
};

const CARPLAY_SCENE = {
  UISceneConfigurationName: 'CarPlay',
  UISceneClassName: 'CPTemplateApplicationScene',
  UISceneDelegateClassName: 'RNTPCarPlaySceneDelegate',
};

const PHONE_ROLE = 'UIWindowSceneSessionRoleApplication';
const CARPLAY_ROLE = 'CPTemplateApplicationSceneSessionRoleApplication';

// Returns the Info.plist with the CarPlay scene added to the scene manifest. Keeps whatever phone scene Expo generated
// (adds Expo's SceneDelegate one only if the manifest has none). Safe to run twice.
function addCarPlayScene(plist) {
  const manifest = plist.UIApplicationSceneManifest ?? {};
  const configs = manifest.UISceneConfigurations ?? {};

  const phoneScenes = Array.isArray(configs[PHONE_ROLE]) ? configs[PHONE_ROLE] : [];
  const carScenes = Array.isArray(configs[CARPLAY_ROLE]) ? configs[CARPLAY_ROLE] : [];

  return {
    ...plist,
    UIApplicationSceneManifest: {
      ...manifest,
      // Apple's CarPlay setup needs a second scene (the car screen) next to the phone's.
      UIApplicationSupportsMultipleScenes: true,
      UISceneConfigurations: {
        ...configs,
        [PHONE_ROLE]: phoneScenes.length > 0 ? phoneScenes : [PHONE_SCENE],
        [CARPLAY_ROLE]: carScenes.some((s) => s.UISceneConfigurationName === CARPLAY_SCENE.UISceneConfigurationName)
          ? carScenes
          : [...carScenes, CARPLAY_SCENE],
      },
    },
  };
}

const withEntitlement = (config) =>
  withEntitlementsPlist(config, (cfg) => {
    cfg.modResults['com.apple.developer.carplay-audio'] = true;
    return cfg;
  });

const withSceneManifest = (config) =>
  withInfoPlist(config, (cfg) => {
    cfg.modResults = addCarPlayScene(cfg.modResults);
    return cfg;
  });

// CarPlay Audio is an Apple capability granted per App ID. A build for an App ID without it fails signing,
// so it is switched on per environment (`carPlay` in app.config.js). When off, the config is returned untouched.
module.exports = (config, props = {}) =>
  props.enabled ? withSceneManifest(withEntitlement(config)) : config;

module.exports.addCarPlayScene = addCarPlayScene;
