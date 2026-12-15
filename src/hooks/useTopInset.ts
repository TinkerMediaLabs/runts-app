import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getStatusBarHeight } from 'react-native-status-bar-height';

// The space the status bar and camera island take at the top of the screen.
// react-native-status-bar-height has a fixed value per iPhone model and misses newer ones (the Dynamic Island on iPhone 14 Pro and later),
// so the content slid under the clock. The real safe-area inset knows; the larger of the two keeps Android exactly as it was.
export default function useTopInset(): number {
  const insets = useSafeAreaInsets();
  return Math.max(insets.top, getStatusBarHeight());
}
