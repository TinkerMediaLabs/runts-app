// Source of PhoneSceneDelegate.swift, written into the iOS project by withCarPlay.
//
// React Native is started in AppDelegate exactly as Expo generates it (expo-updates sets itself up inside that call, and a
// launch from CarPlay alone still runs the JavaScript). The phone scene takes over the root view controller from the launch window.
// With scenes, iOS no longer tells the app delegate about opened links, so this scene forwards them
// (universal links, runts:// sign-in callbacks) to the app delegate's existing handlers.
const PHONE_SCENE_DELEGATE = `import UIKit

// The phone's window scene (added for CarPlay). React Native is started in AppDelegate, exactly as Expo generates it,
// so expo-updates sets itself up and a launch from CarPlay alone still runs the JavaScript.
// When the phone scene connects, it takes over the root view controller from the launch window.
class PhoneSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let appDelegate = UIApplication.shared.delegate as? AppDelegate
    let launchWindow = appDelegate?.window
    let rootViewController = launchWindow?.rootViewController
    launchWindow?.rootViewController = nil
    launchWindow?.isHidden = true

    let window = UIWindow(windowScene: windowScene)
    window.rootViewController = rootViewController
    self.window = window
    appDelegate?.window = window
    window.makeKeyAndVisible()

    // A link that launched the app arrives here instead of in the app delegate.
    for context in connectionOptions.urlContexts { forward(url: context.url) }
    if let activity = connectionOptions.userActivities.first { forward(activity: activity) }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts { forward(url: context.url) }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    forward(activity: userActivity)
  }

  private func forward(url: URL) {
    _ = UIApplication.shared.delegate?.application?(UIApplication.shared, open: url, options: [:])
  }

  private func forward(activity: NSUserActivity) {
    _ = UIApplication.shared.delegate?.application?(UIApplication.shared, continue: activity, restorationHandler: { _ in })
  }
}
`;

module.exports = { PHONE_SCENE_DELEGATE };
