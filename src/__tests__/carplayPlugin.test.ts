// eslint-disable-next-line @typescript-eslint/no-require-imports
const withCarPlay = require('../../plugins/withCarPlay');
const { addCarPlayScene } = withCarPlay;

// What Expo SDK 58 generates in Info.plist (trimmed to the scene manifest).
const EXPO_PLIST = {
  CFBundleName: 'Runts',
  UIApplicationSceneManifest: {
    UIApplicationSupportsMultipleScenes: false,
    UISceneConfigurations: {
      UIWindowSceneSessionRoleApplication: [
        {
          UISceneConfigurationName: 'Default Configuration',
          UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
        },
      ],
    },
  },
};

describe('addCarPlayScene', () => {
  it("keeps Expo's phone scene exactly as generated (Expo's SceneDelegate creates the window)", () => {
    const out = addCarPlayScene(EXPO_PLIST);
    expect(out.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication).toEqual(
      EXPO_PLIST.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication
    );
  });

  it('adds the CarPlay scene using the player library delegate', () => {
    const out = addCarPlayScene(EXPO_PLIST);
    expect(out.UIApplicationSceneManifest.UISceneConfigurations.CPTemplateApplicationSceneSessionRoleApplication).toEqual([
      {
        UISceneConfigurationName: 'CarPlay',
        UISceneClassName: 'CPTemplateApplicationScene',
        UISceneDelegateClassName: 'RNTPCarPlaySceneDelegate',
      },
    ]);
  });

  it('turns multiple scenes on and leaves other plist keys alone', () => {
    const out = addCarPlayScene(EXPO_PLIST);
    expect(out.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes).toBe(true);
    expect(out.CFBundleName).toBe('Runts');
  });

  it('is safe to run twice', () => {
    const once = addCarPlayScene(EXPO_PLIST);
    expect(addCarPlayScene(once)).toEqual(once);
  });

  it("adds Expo's phone scene when the manifest has none", () => {
    const out = addCarPlayScene({ CFBundleName: 'Runts' });
    expect(out.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication).toEqual([
      {
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
      },
    ]);
  });

  it('does not write its own phone delegate or touch AppDelegate any more', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../plugins/withCarPlay.js'), 'utf8');
    expect(src).not.toContain('PhoneSceneDelegate');
    expect(src).not.toContain('AppDelegate.swift');
  });
});

describe('withCarPlay switch', () => {
  it('returns the config untouched when CarPlay is not enabled for the environment', () => {
    const config = { name: 'Runts-Dev' };
    expect(withCarPlay(config)).toBe(config);
    expect(withCarPlay(config, { enabled: false })).toBe(config);
    expect(config).toEqual({ name: 'Runts-Dev' });
  });

  it('changes the config when enabled', () => {
    const out = withCarPlay({ name: 'Runts' }, { enabled: true });
    expect(Object.keys(out.mods?.ios ?? {}).length).toBeGreaterThan(0);
  });
});
