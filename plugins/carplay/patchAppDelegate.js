// Prepares the AppDelegate.swift that Expo generates, for CarPlay's window-scene lifecycle.
//
// IMPORTANT: this does NOT change how React Native starts. AppDelegate keeps creating the launch window and calling
// startReactNative, because expo-updates initialises itself inside that call. (An earlier version replaced it with
// initializeReactHost and crashed at launch: "AppController.sharedInstance was called before the module was initialized".)
// PhoneSceneDelegate takes the root view controller from this launch window when the phone scene connects.
// All this function guarantees is the `var window: UIWindow?` property that PhoneSceneDelegate hands its window to.
// If the generated file does not look the way this expects (a new Expo version changed it), this THROWS
// so the build fails loudly instead of producing an app that does not open.

const CLASS_LINE = /(public\s+class\s+AppDelegate\s*:\s*ExpoAppDelegate\s*\{\n)/;
const START_CALL = /startReactNative\(/;

function patchAppDelegate(source) {
  let out = source;

  if (!START_CALL.test(out)) {
    throw new Error(
      'withCarPlay: the generated AppDelegate.swift does not call startReactNative. ' +
      'The Expo template changed; check plugins/carplay/patchAppDelegate.js and PhoneSceneDelegate.'
    );
  }

  if (!/var\s+window\s*:\s*UIWindow\?/.test(out)) {
    if (!CLASS_LINE.test(out)) {
      throw new Error('withCarPlay: could not find "class AppDelegate: ExpoAppDelegate" in the generated AppDelegate.swift.');
    }
    out = out.replace(CLASS_LINE, '$1  var window: UIWindow?\n');
  }

  return out;
}

module.exports = { patchAppDelegate };
