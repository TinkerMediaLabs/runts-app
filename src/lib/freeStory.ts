// The phone's copy of the person's free story status, with the calls to the free-story function.
// The server owns the truth (see amplify/functions/free-story); this keeps a copy for tiles, the Premium sheet and the reminder.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as ExpoNotifications from 'expo-notifications';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { getDataAccess } from './dataAccess';
import type { FreeStatus } from './freeStoryRule';

let client: ReturnType<typeof generateClient<Schema>> | null = null;
let status: FreeStatus | null = null;
let loadedAt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let appStateHooked = false;
let premiumUser = false;
const listeners = new Set<() => void>();
const STALE_MS = 60_000;
const REMINDER_ID = 'free-story-unlock';

const emit = () => listeners.forEach(l => l());

async function call(action: 'status' | 'finish' | 'release', storyId?: string): Promise<any> {
  client = client ?? generateClient<Schema>();
  const { data, errors } = await client.mutations.freeStory({ action, storyId });
  if (errors?.length || !data) throw new Error(errors?.[0]?.message ?? 'Free story request failed');
  return JSON.parse(data);
}

function apply(res: any) {
  status = {
    enabled: !!res.enabled, slotOpen: !!res.slotOpen, activeStoryId: res.activeStoryId ?? null,
    nextFreeAt: Number(res.nextFreeAt) || 0, intervalDays: Number(res.intervalDays) || 5,
    skewMs: (Number(res.serverNow) || Date.now()) - Date.now(),
  };
  loadedAt = Date.now();
  // Look again when the wait ends, so tiles unlock without reopening the app (a timer cannot be longer than ~24 days).
  if (timer) { clearTimeout(timer); timer = null; }
  if (status.enabled && !status.slotOpen && status.nextFreeAt > 0) {
    const ms = status.nextFreeAt - (Date.now() + status.skewMs) + 500;
    if (ms > 0) timer = setTimeout(() => { refreshFreeStory(true).catch(() => {}); }, Math.min(ms, 2_000_000_000));
  }
  scheduleUnlockReminder(status).catch(() => {});
  emit();
}

// One local reminder for when the next free story opens. It never asks for permission (the sign-in flow already does);
// without permission, or when Premium, or when the rule is off or the slot is already open, there is no reminder.
async function scheduleUnlockReminder(s: FreeStatus) {
  // Subscribers and an inactive rule have no reminder.
  if (premiumUser || !s.enabled) { try { await ExpoNotifications.cancelScheduledNotificationAsync(REMINDER_ID); } catch { /* none */ } return; }
  // Nothing started (or the slot was released): any reminder left over from an earlier start is stale.
  if (s.nextFreeAt <= 0) { try { await ExpoNotifications.cancelScheduledNotificationAsync(REMINDER_ID); } catch { /* none */ } return; }
  // The wait has ended: leave the reminder alone. It is due now, and the refresh that brought us here can run a moment
  // BEFORE the phone delivers it, so cancelling here would swallow the very notification it was scheduled for.
  if (s.slotOpen) return;
  const at = new Date(s.nextFreeAt - s.skewMs);
  if (at.getTime() <= Date.now() + 5_000) return;
  const { status: perm } = await ExpoNotifications.getPermissionsAsync();
  if (perm !== 'granted') return;
  // Scheduling with the same identifier replaces an earlier reminder, so a changed start time never leaves two.
  await ExpoNotifications.scheduleNotificationAsync({
    identifier: REMINDER_ID,
    content: { title: 'Your next free story is ready', body: 'Pick one and press play.' },
    trigger: { type: ExpoNotifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
}

let inFlight: Promise<void> | null = null;
export function refreshFreeStory(force = false): Promise<void> {
  if (getDataAccess() === 'guest') return Promise.resolve();
  if (!force && status && Date.now() - loadedAt < STALE_MS) return Promise.resolve();
  // Many tiles ask at once when a list opens: they share one request. A FORCED refresh (something just changed on the server)
  // never joins a request that is already under way, because that one may have been answered before the change.
  if (inFlight && !force) return inFlight;
  const run = (inFlight ?? Promise.resolve()).catch(() => {}).then(() => call('status')).then(apply);
  const tracked: Promise<void> = run.finally(() => { if (inFlight === tracked) inFlight = null; });
  inFlight = tracked;
  return tracked;
}

/**
 * They pressed play and the server is about to start the story: lock the other tiles at once instead of waiting for the
 * player to finish loading. The refresh that follows (noteFreeStart, or the failure path) brings the true answer.
 */
export function markFreeStartLocal(storyId: string) {
  if (!status?.enabled) return;
  status = { ...status, slotOpen: false, activeStoryId: storyId, nextFreeAt: Date.now() + status.skewMs + status.intervalDays * 86_400_000 };
  emit();
}

/** They pressed play on a story and the server started it: look again so tiles lock and the reminder is set. */
export const noteFreeStart = () => refreshFreeStory(true).catch(() => {});

export async function finishFreeStory(storyId: string): Promise<void> {
  try { apply(await call('finish', storyId)); } catch (e) { console.warn('finishFreeStory', e); }
}

/** They left inside the first minute: give the slot back. */
export async function releaseFreeStory(storyId: string): Promise<void> {
  try { apply(await call('release', storyId)); } catch (e) { console.warn('releaseFreeStory', e); }
}

export function resetFreeStory() {
  status = null; loadedAt = 0;
  if (timer) { clearTimeout(timer); timer = null; }
  ExpoNotifications.cancelScheduledNotificationAsync(REMINDER_ID).catch(() => {});
  emit();
}

export const getFreeStatus = () => status;

/** Subscribers have no free story wait, so their reminder is cancelled. */
export function setFreeStoryPremium(isPremium: boolean) {
  premiumUser = isPremium;
  if (isPremium) ExpoNotifications.cancelScheduledNotificationAsync(REMINDER_ID).catch(() => {});
}

/** The current status (null until loaded, or for a guest). Loads it on first use and again when the app returns to the foreground. */
export function useFreeStory(): FreeStatus | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      if (!appStateHooked) {
        appStateHooked = true;
        AppState.addEventListener('change', s => { if (s === 'active' && listeners.size) refreshFreeStory().catch(() => {}); });
      }
      refreshFreeStory().catch(() => {});
      return () => { listeners.delete(cb); };
    },
    () => status,
    () => status,
  );
}
