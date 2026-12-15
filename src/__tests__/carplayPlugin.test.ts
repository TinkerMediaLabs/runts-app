// eslint-disable-next-line @typescript-eslint/no-require-imports
const { patchAppDelegate } = require('../../plugins/carplay/patchAppDelegate');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PHONE_SCENE_DELEGATE } = require('../../plugins/carplay/phoneSceneDelegate');

// What Expo's template generates (SDK 54), trimmed to the parts the plugin touches.
const TEMPLATE = `import Expo
import React
import ReactAppDependencyProvider

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    bindReactNativeFactory(factory)

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

describe('patchAppDelegate', () => {
  it('leaves the way React Native starts untouched (expo-updates initialises inside startReactNative)', () => {
    const out = patchAppDelegate(TEMPLATE);
    expect(out).toBe(TEMPLATE);
    expect(out).toContain('factory.startReactNative(');
    expect(out).not.toContain('initializeReactHost');
  });

  it('is safe to run twice', () => {
    const once = patchAppDelegate(TEMPLATE);
    expect(patchAppDelegate(once)).toBe(once);
  });

  it('adds the window property when the template has none', () => {
    const out = patchAppDelegate(TEMPLATE.replace('  var window: UIWindow?\n\n', ''));
    expect(out).toContain('var window: UIWindow?');
  });

  it('fails loudly when the template is not recognised', () => {
    expect(() => patchAppDelegate('public class AppDelegate: ExpoAppDelegate {\n}\n')).toThrow('withCarPlay');
  });
});

describe('PhoneSceneDelegate source', () => {
  it('takes the root view controller from the launch window and forwards links', () => {
    expect(PHONE_SCENE_DELEGATE).toContain('class PhoneSceneDelegate: UIResponder, UIWindowSceneDelegate');
    expect(PHONE_SCENE_DELEGATE).toContain('launchWindow?.rootViewController');
    expect(PHONE_SCENE_DELEGATE).toContain('openURLContexts');
    expect(PHONE_SCENE_DELEGATE).toContain('continue userActivity');
  });

  it('does not start React Native itself (that would run the JS twice and skip expo-updates set-up order)', () => {
    expect(PHONE_SCENE_DELEGATE).not.toContain('startReactNative');
    expect(PHONE_SCENE_DELEGATE).not.toContain('initializeReactHost');
  });
});

describe('withCarPlay switch', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const withCarPlay = require('../../plugins/withCarPlay');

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
