import { useApp } from '@/context/AppContext';
import { useFreeStory } from '@/lib/freeStory';
import { isFreeLocked } from '@/lib/freeStoryRule';

/**
 * Returns true if a story should be locked behind the paywall.
 *
 * Logic:
 * - story.isPremium === true → always locked (regardless of genre)
 * - story.isPremium === false → always free (explicit override)
 * - story.isPremium === null/undefined → locked if genre isPremiumGenre === true
 */
export function useIsLocked(story: any, primaryTag?: any): boolean {
    const { isPremium: userIsPremium } = useApp();
    const free = useFreeStory();

    if (userIsPremium) return false; // premium users never locked

    // Free story rule: every story is Premium except their free story, or any story while their free slot is open.
    if (free?.enabled) return isFreeLocked(free, false, story?.id);

    if (story?.isPremium === true)  return true;
    if (story?.isPremium === false) return false;

    // Fall back to genre-level check
    return primaryTag?.isPremiumGenre === true;
}