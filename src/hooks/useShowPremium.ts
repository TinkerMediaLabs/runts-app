import { useApp } from '@/context/AppContext';
import { useFreeStory } from '@/lib/freeStory';
import { isFreeLocked } from '@/lib/freeStoryRule';

/**
 * Should this story's tile carry the PREMIUM mark? Under the free story rule (CMS switch 'freeStoryMode') every story is
 * Premium except the person's free story, and while their free slot is open nothing is marked. With the rule off, the
 * story's own Premium flag decides, as before. Subscribers never see the mark (PremiumBadge also hides it for them).
 */
export function useShowPremium(storyId: string | null | undefined, flag: boolean | null | undefined): boolean {
  const { isPremium: userIsPremium } = useApp();
  const free = useFreeStory();
  if (free?.enabled) return isFreeLocked(free, userIsPremium, storyId);
  return flag === true;
}
