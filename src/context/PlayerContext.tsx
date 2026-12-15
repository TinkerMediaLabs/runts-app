import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import TrackPlayer, { usePlaybackState, useIsPlaying, PlaybackState, Event } from '@rntp/player';
import { audioEngine } from '@/features/audio/audioEngine';
import { usePlayerUI } from '@/context/PlayerUIContext';
import { generateClient } from 'aws-amplify/data';
import { getCurrentUser } from 'aws-amplify/auth';
import type { Schema } from '../../amplify/data/resource';
import { useQueryClient } from '@tanstack/react-query';
import { upsertInProgressStory, getInProgressSeconds } from '@/hooks/queries/useInProgressStories';
import { Hub } from 'aws-amplify/utils';
import { getDefaultPlaybackSpeed, getAutoplayEnabled } from '@/lib/audioSettings';
import { useApp } from '@/context/AppContext';
import { navigate } from '@/navigation/RootNavigator';
import { storyBlock, type StoryBlock } from '@/lib/storyAccess';
import { showChip } from '@/lib/chip';

import { Analytics } from '@/lib/analytics';
import { findFinished, findPinned, findInProgress, findRating } from '@/lib/userStoryLookups';
import { unwrap, warnOnErrors } from '@/lib/amplifyResult';
import { withTimeout } from '@/lib/withTimeout';
import { storyIdFromMediaId } from '@/features/audio/carBrowseTree';
import { endedNaturally } from '@/lib/carPlayback';
import { stopPreview } from '@/features/audio/preview';
import { getDataAccess } from '../lib/dataAccess';
import { askForAccount } from '../lib/requireAccount';
import { audioLinks } from '../lib/audioLinks';
import { listening } from '../lib/listening';
import { FREE_START_SECONDS } from '../lib/freeStoryRule';
import { refreshFreeStory, getFreeStatus, noteFreeStart, markFreeStartLocal, finishFreeStory, releaseFreeStory, resetFreeStory, setFreeStoryPremium } from '../lib/freeStory';

const client = generateClient<Schema>();

const PROGRESS_INTERVAL_MS = 10000;

type Track = {
    id: string;
    title: string;
    artwork?: string;
    artist?: string;
    url: string;
};

type PlayerState = {
    currentTrack: Track | null;
    isPlaying: boolean;
    playbackRate: number;
    playError: string | null;
    isResuming: boolean;   // finding the saved place: the progress bar shows a loading line and cannot be dragged
    pendingRatingStoryId: string | null;
    pendingRatingTitle: string | null;
    pendingRatingArtwork: string | null;
};

const PlayerContext = createContext<any>(null);

export const PlayerProvider = ({ children }: any) => {

    const [state, setState] = useState<PlayerState>({
        currentTrack:         null,
        isPlaying:            false,
        playbackRate:         1,
        playError:            null,
        isResuming:           false,
        pendingRatingStoryId: null,
        pendingRatingTitle:   null,
        pendingRatingArtwork: null,
    });

    const { refreshProfile, eroticEnabled, eroticInPlaylist, isPremium } = useApp();

    // Refs keep loadPlaylist free from stale closure issues — it's called from
    // handleTrackEnd which lives inside a useEffect
    const eroticEnabledRef    = useRef(eroticEnabled);
    const eroticInPlaylistRef = useRef(eroticInPlaylist);
    const isPremiumRef         = useRef(isPremium);
    const lastPlayedStoryIdRef = useRef<string | null>(null);
    useEffect(() => { isPremiumRef.current = isPremium; setFreeStoryPremium(isPremium); }, [isPremium]);

    // Free story rule: a story started with the free slot counts as started after FREE_START_SECONDS of listening. If the
    // person leaves before that, the slot is given back (the server allows it only just after the start, and only a few times a day).
    const freeWatchRef = useRef<{ storyId: string; playedMs: number } | null>(null);
    const releaseEarlyFreeStory = async () => {
        const w = freeWatchRef.current;
        freeWatchRef.current = null;
        if (w && w.playedMs < FREE_START_SECONDS * 1000) { Analytics.freeStoryReleased({ storyId: w.storyId }); await releaseFreeStory(w.storyId); }
    };
    useEffect(() => { eroticEnabledRef.current    = eroticEnabled;    }, [eroticEnabled]);
    useEffect(() => { eroticInPlaylistRef.current = eroticInPlaylist; }, [eroticInPlaylist]);

    const sleepTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sleepIntervalRef  = useRef<ReturnType<typeof setInterval> | null>(null);
    const sleepFadeRef      = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [sleepMinutesLeft, setSleepMinutesLeft] = useState<number | null>(null);
    // "End of story" sleep timer: when the current story finishes, stop instead of playing the next one.
    const [sleepEndOfStory, setSleepEndOfStory] = useState(false);
    const sleepEndRef = useRef(false);

    const playlistRef      = useRef<any[]>([]);
    const playlistIndexRef = useRef(-1);
    const [hasNextTrack, setHasNextTrack] = useState(false);
    // Set when a story ends with nothing queued to autoplay; drives the "Keep going" suggestions sheet.
    const [keepGoingStoryId, setKeepGoingStoryId] = useState<string | null>(null);
    const [nextTrackInfo, setNextTrackInfo] = useState<any>(null);

    const { expand } = usePlayerUI();
    const queryClient = useQueryClient();

    const currentTrackRef  = useRef<Track | null>(null);
    const isPlayingRef     = useRef(false);
    const progressInterval = useRef<ReturnType<typeof setInterval> | null>(null);
    // The story the car started. Its listening is counted on the server from the player's own 15-second posts (car-progress,
    // specs section 87), so the phone must not count it again.
    const carStoryRef = useRef<string | null>(null);
    // Last sampled position of the current story, to tell whether a car-queue change was a natural ending.
    const lastPositionRef   = useRef<{ id: string; position: number; duration: number } | null>(null);

    // ── Playback state listener for track completion ──────────────────────────
    const playbackState = usePlaybackState();
    const prevPlaybackStateRef = useRef<PlaybackState | null>(null);
    const playbackStateRef = useRef<PlaybackState>(playbackState);
    playbackStateRef.current = playbackState;
    const nativePlaying = useIsPlaying();

    useEffect(() => {
        const justEnded =
            playbackState === PlaybackState.Ended &&
            prevPlaybackStateRef.current !== PlaybackState.Ended;

        if (justEnded) handleTrackEnd();

        prevPlaybackStateRef.current = playbackState;
    }, [playbackState]);

    // `opts.track` finishes a specific story (used when the car queue moves on by itself); `midQueue` skips the
    // autoplay / close-player step because the car's own queue is already playing the next story.
    const handleTrackEnd = async (opts?: { track?: Track | null; midQueue?: boolean }) => {
        const track = opts?.track ?? currentTrackRef.current;
        const storyId = track?.id;
        if (!storyId) return;

        stopProgressTracking();

        Analytics.storyCompleted({
            storyId,
            title: track?.title ?? '',
            author: track?.artist,
        });

        // Free story rule: reaching the end uses up their free story. The saved link is dropped so it cannot be replayed from the cache.
        if (!isPremiumRef.current && getFreeStatus()?.enabled && getFreeStatus()?.activeStoryId === storyId) {
            if (freeWatchRef.current?.storyId === storyId) freeWatchRef.current = null;
            if (track?.url) audioLinks.forget(track.url);
            Analytics.freeStoryFinished({ storyId });
            finishFreeStory(storyId);
        }

        try {
            const { userId } = await getCurrentUser();

            // ── Mark as finished (first time only) ───────────────────────────
            const existingFinished = await findFinished(userId, storyId);
            const isFirstCompletion = !existingFinished.length;
            if (isFirstCompletion) {
                unwrap(await client.models.UserFinishedStory.create({
                    userId,
                    storyId,
                    finishedAt: new Date().toISOString(),
                }), 'Mark story finished');
                setState(prev => ({
                    ...prev,
                    pendingRatingStoryId: storyId,
                    pendingRatingTitle:   track?.title ?? '',
                    pendingRatingArtwork: track?.artwork ?? '',
                }));

                try {
                    const [{ data: story }, { data: user }] = await Promise.all([
                        client.models.Story.get({ id: storyId }),
                        client.models.User.get({ id: userId }),
                    ]);
                    unwrap(await client.models.User.update({
                        id:                   userId,
                        totalStoriesFinished: (user?.totalStoriesFinished ?? 0) + 1,
                        totalListenSeconds:   (user?.totalListenSeconds   ?? 0) + (story?.duration ?? 0),
                    }), 'Update listening stats');
                    await refreshProfile();
                } catch (err) {
                    console.warn('Profile stats update error:', err);
                }
            } else {
                // Finished before but never rated: still ask for a rating.
                try {
                    const rated = await findRating(userId, storyId);
                    if (!rated.length) {
                        setState(prev => ({
                            ...prev,
                            pendingRatingStoryId: storyId,
                            pendingRatingTitle:   track?.title ?? '',
                            pendingRatingArtwork: track?.artwork ?? '',
                        }));
                    }
                } catch (err) {
                    console.warn('Rating lookup error:', err);
                }
            }

            // ── Find the next pinned story BEFORE unpinning this one ─────────
            // The playlist window is built from this story's pin, so it must be
            // loaded while the pin still exists.
            // (Car queue: skip this, so it cannot overwrite the playlist info of the story that is now playing.)
            const playlistBefore = opts?.midQueue ? [] : await loadPlaylist(storyId);
            const finishedIndex  = playlistBefore.findIndex((s: any) => s.id === storyId);
            if (finishedIndex >= 0) playlistIndexRef.current = finishedIndex;
            const hasNextToPlay  = finishedIndex >= 0 && finishedIndex < playlistBefore.length - 1;

            // ── Remove from pinned ────────────────────────────────────────────
            const pinned = await findPinned(userId, storyId);
            for (const p of pinned) warnOnErrors(await client.models.UserPinnedStory.delete({ id: p.id }), 'Unpin finished story');

            // ── Remove from in-progress ───────────────────────────────────────
            const inProgress = await findInProgress(userId, storyId);
            for (const p of inProgress) warnOnErrors(await client.models.UserInProgressStory.delete({ id: p.id }), 'Clear finished story progress');

            // ── Invalidate caches ─────────────────────────────────────────────
            queryClient.invalidateQueries({ queryKey: ['finishedStories'] });
            queryClient.invalidateQueries({ queryKey: ['pinnedStories'] });
            queryClient.invalidateQueries({ queryKey: ['isPinned'] });
            queryClient.invalidateQueries({ queryKey: ['storyProgress', storyId] });
            queryClient.invalidateQueries({ queryKey: ['inProgressStories'] });
            queryClient.invalidateQueries({ queryKey: ['eroticInProgressStories'] });

            if (opts?.midQueue) return;

            // ── Autoplay next in playlist or stop ─────────────────────────────
            const autoplay = await getAutoplayEnabled();

            const stopAtEnd = sleepEndRef.current;
            if (!stopAtEnd && autoplay && hasNextToPlay) {
                await playNext();
            } else {
                await closePlayerAfterCompletion();
                // Asleep: no suggestions sheet.
                if (!stopAtEnd) setKeepGoingStoryId(storyId);
            }

        } catch (err) {
            console.error('Track completion error:', err);
            setState(prev => ({ ...prev, isPlaying: false }));
        }
    };

    // ── Progress tracking ─────────────────────────────────────────────────────
    const startProgressTracking = (storyId: string) => {
        stopProgressTracking();
        progressInterval.current = setInterval(async () => {
            if (!isPlayingRef.current) return;
            if (freeWatchRef.current?.storyId === storyId) freeWatchRef.current.playedMs += PROGRESS_INTERVAL_MS;
            if (carStoryRef.current !== storyId) void listening.track(storyId, PROGRESS_INTERVAL_MS);   // the listening record (Creator Pool): real played time (a car story is counted by the server instead)
            try {
                const position = audioEngine.getCurrentPosition();
                if (position > 0) {
                    lastPositionRef.current = { id: storyId, position, duration: audioEngine.getDuration() };
                    await upsertInProgressStory(storyId, position);
                    queryClient.invalidateQueries({ queryKey: ['storyProgress', storyId] });
                    queryClient.invalidateQueries({ queryKey: ['inProgressStories'] });
                    queryClient.invalidateQueries({ queryKey: ['eroticInProgressStories'] });
                }
            } catch (err) {
                console.error('Progress save error:', err);
            }
        }, PROGRESS_INTERVAL_MS);
    };

    const stopProgressTracking = () => {
        void listening.flush();   // send what has played since the last report
        if (progressInterval.current) {
            clearInterval(progressInterval.current);
            progressInterval.current = null;
        }
    };

    // Play from a chosen place (a bookmark): the player moves there before any sound, like a resume.
    const playTrackAt = async (track: Track, seekSeconds: number) => {
        await playTrack(track, seekSeconds);
    };

    // ── Play ──────────────────────────────────────────────────────────────────
    const playTrack = async (track: Track, startOverride?: number) => {
        carStoryRef.current = null;          // started from the phone: the phone counts its listening
        // Guests cannot play full stories (every normal entry point asks first; this is the backstop).
        if (getDataAccess() === 'guest') { askForAccount('listen to the full story', track?.id ? { kind: 'story', id: track.id } : undefined); return; }
        // Leaving a free story inside its first minute gives the free slot back, before this play asks for one.
        if (freeWatchRef.current && freeWatchRef.current.storyId !== track?.id) await releaseEarlyFreeStory();
        // Free story rule: know where their free story stands before deciding (cheap when loaded in the last minute).
        if (!isPremiumRef.current) { try { await refreshFreeStory(); } catch { /* offline: the server still enforces */ } }
        // Backstop for a lapsed subscriber: pinned, downloaded or bookmarked Premium / erotic stories do not start.
        if (track?.id) {
            try {
                // The story is almost always cached already (tiles and the story page fill ['story', id]).
                const storyRow: any = queryClient.getQueryData(['story', track.id])
                    ?? (await client.models.Story.get({ id: track.id })).data;
                const blocked = await blockFor(storyRow);
                if (blocked === 'erotic') { showChip('Erotic content is a Premium feature. Turn it on in Settings.', 'error'); return; }
                if (blocked === 'premium') { navigate('StoryScreen', { storyID: track.id, source: 'blocked_play' }); return; }
            } catch { /* offline: fall through, downloaded stories must still play for Premium users */ }
        }
        stopPreview();   // a story preview and the main player never play together
        setKeepGoingStoryId(null);
        setState(prev => ({ ...prev, playError: null }));

        try {
            currentTrackRef.current = track;
            isPlayingRef.current    = true;

            setState(prev => ({
                ...prev,
                currentTrack: track,
                isPlaying:    true,
                playError:    null,
            }));

            expand();

            const savedSeconds = await getInProgressSeconds(track.id);
            // A chosen place (bookmark) wins over the saved resume place.
            const seekTarget = startOverride ?? savedSeconds;

            // ── Pre-roll ad for new stories (not resume, not premium) ─────────────
            const isNewStory = track.id !== lastPlayedStoryIdRef.current;
            // if (isNewStory && savedSeconds === 0 && !isPremiumRef.current) {
            //     await Ads.showPreRoll();
            // }
            lastPlayedStoryIdRef.current = track.id;
            // ─────────────────────────────────────────────────────────────────────

            // Resuming a story that is not already loaded: go to the saved place before any audio plays, and
            // show the loading line on the progress bar until the player confirms the position.
            const needsSeek = seekTarget > 0 && audioEngine.currentId !== track.id;
            if (needsSeek) setState(prev => ({ ...prev, isResuming: true }));

            const freeBefore = getFreeStatus();
            const freeRule = !isPremiumRef.current && !!freeBefore?.enabled;
            const newFreeStart = freeRule && freeBefore!.activeStoryId !== track.id;
            // Only a NEW free start asks the server (it starts the story). Resuming the free story they already have plays from
            // the saved link at once, so Continue Listening is as fast as before.
            audioEngine.freeRuleOn = newFreeStart;
            if (newFreeStart) markFreeStartLocal(track.id);
            await audioEngine.play(track, needsSeek ? seekTarget : (startOverride ?? 0));
            if (newFreeStart) {
                freeWatchRef.current = { storyId: track.id, playedMs: 0 };
                Analytics.freeStoryStarted({ storyId: track.id, intervalDays: freeBefore?.intervalDays });
                noteFreeStart();   // look again: the other tiles turn Premium and the unlock reminder is set
            }
            if (needsSeek) {
                let there = await audioEngine.waitForPosition(seekTarget, 4000);
                if (!there) {
                    await audioEngine.seek(seekTarget);                         // the first seek was too early
                    there = await audioEngine.waitForPosition(seekTarget, 2500);
                }
                setState(prev => ({ ...prev, isResuming: false }));
            }
            // Every real start counts (first listens and resumes); `resumed` tells them apart.
            Analytics.storyPlayStarted({ storyId: track.id, title: track.title, author: track.artist, resumed: savedSeconds > 0 });

            const playlist = await withTimeout(loadPlaylist(track.id), 4000, [] as any[]);
            const index    = playlist.findIndex((s: any) => s.id === track.id);
            playlistIndexRef.current = index;
            const hasNext = index >= 0 && index < playlist.length - 1;
            setHasNextTrack(hasNext);
            const nextItem = hasNext ? playlist[index + 1] : null;
            setNextTrackInfo(nextItem ? {
                id: nextItem.id,
                title: nextItem.title ?? '',
                artist: nextItem.authorName ?? '',
                artwork: nextItem.imageUri ?? '',
                duration: nextItem.duration ?? 0,
            } : null);

            if (savedSeconds > 0) {
                // Already at the saved place (moved there before playing).
            } else {
                const defaultSpeed = await getDefaultPlaybackSpeed();
                if (defaultSpeed !== 1) {
                    await audioEngine.setRate(defaultSpeed);
                    setState(prev => ({ ...prev, playbackRate: defaultSpeed }));
                }
                queryClient.invalidateQueries({ queryKey: ['story', track.id] });
                try {
                    await client.mutations.incrementListenCount({ storyId: track.id });
                } catch (err) {
                    console.warn('incrementListenCount error:', err);
                }
            }

            startProgressTracking(track.id);

        } catch (err) {
            isPlayingRef.current    = false;
            currentTrackRef.current = null;
            setState(prev => ({
                ...prev,
                isResuming:   false,
                isPlaying:    false,
                currentTrack: null,
                playError:    err instanceof Error ? err.message : 'Failed to load audio. Please try again.',
            }));
            stopProgressTracking();
            if (!isPremiumRef.current) refreshFreeStory(true).catch(() => {});   // undo the early lock if the server refused
            console.error('PLAY ERROR', err);
        }
    };

    // ── Car playback ──────────────────────────────────────────────────────────
    // In a car the native player starts a story from the car list and moves through the folder by itself, without
    // the app. When the app is running it hears each change here and takes over bookkeeping exactly as for a
    // story started on the phone: current track, resume position, progress saving, playlist info, and marking
    // the previous story finished if it ended on its own.
    const adoptCarStory = async (storyId: string) => {
        const prev = currentTrackRef.current;
        carStoryRef.current = storyId;      // from now on the car's own posts count this story's listening
        if (prev?.id === storyId) return;

        const last = lastPositionRef.current;
        if (prev && last && last.id === prev.id && endedNaturally(last.position, last.duration)) {
            handleTrackEnd({ track: prev, midQueue: true }); // not awaited: it only needs the old track
        }
        stopProgressTracking();

        let story: any = null;
        let authorName: string | undefined;
        try {
            story = (await client.models.Story.get({ id: storyId })).data;
            if (story?.authorId) authorName = (await client.models.Author.get({ id: story.authorId })).data?.name ?? undefined;
        } catch (err) {
            console.warn('[Car] could not load the story the car started', err);
        }
        if (!story?.audioUri) return;

        const track: Track = {
            id: storyId,
            title: story.title,
            url: story.audioUri,
            artwork: story.imageUri ?? undefined,
            artist: authorName,
        };
        currentTrackRef.current = track;
        isPlayingRef.current = true;
        lastPlayedStoryIdRef.current = storyId;
        lastPositionRef.current = null;
        audioEngine.adopt(track);
        setKeepGoingStoryId(null);
        setState(prev => ({ ...prev, currentTrack: track, isPlaying: true, playError: null }));

        try {
            const saved = await getInProgressSeconds(storyId);
            Analytics.noteSource(storyId, 'car');
            Analytics.storyPlayStarted({ storyId, title: track.title, author: track.artist, resumed: saved > 0 });
            if (saved > 0) {
                if (audioEngine.getCurrentPosition() < 5) await audioEngine.seek(saved);
            } else {
                queryClient.invalidateQueries({ queryKey: ['story', storyId] });
                client.mutations.incrementListenCount({ storyId }).catch(err => console.warn('incrementListenCount error:', err));
            }
            const playlist = await withTimeout(loadPlaylist(storyId), 4000, [] as any[]);
            const index = playlist.findIndex((s: any) => s.id === storyId);
            playlistIndexRef.current = index;
            setHasNextTrack(index >= 0 && index < playlist.length - 1);
        } catch (err) {
            console.warn('[Car] could not finish setting up the story', err);
        }
        if (currentTrackRef.current?.id === storyId) startProgressTracking(storyId);
    };

    // The listener is added once; this ref always points at the latest version of the function above.
    const adoptCarStoryRef = useRef(adoptCarStory);
    adoptCarStoryRef.current = adoptCarStory;
    useEffect(() => {
        const sub = TrackPlayer.addEventListener(Event.MediaItemTransition, (e) => {
            const id = storyIdFromMediaId(e.item?.mediaId ?? '');
            if (id) adoptCarStoryRef.current(id);
        });
        return () => sub.remove();
    }, []);

    // ── Controls ──────────────────────────────────────────────────────────────
    const pause = async () => {
        isPlayingRef.current = false;
        await audioEngine.pause();
        void listening.flush();
        setState(prev => ({ ...prev, isPlaying: false }));

        // The track can change or clear while the save is in flight, so its id is read once, up front.
        const savingId = currentTrackRef.current?.id;
        if (savingId) {
            try {
                const position = audioEngine.getCurrentPosition();
                if (position > 0) {
                    await upsertInProgressStory(savingId, position);
                    queryClient.invalidateQueries({ queryKey: ['storyProgress', savingId] });
                    queryClient.invalidateQueries({ queryKey: ['inProgressStories'] });
                    queryClient.invalidateQueries({ queryKey: ['eroticInProgressStories'] });
                }
            } catch (err) {
                console.error('Pause progress save error:', err);
            }
        }
    };

    const resume = async () => {
        stopPreview();
        isPlayingRef.current = true;
        await audioEngine.resume();
        setState(prev => ({ ...prev, isPlaying: true }));
        if (currentTrackRef.current) {
            startProgressTracking(currentTrackRef.current.id);
        }
    };

    // ── Follow the real player ────────────────────────────────────────────────
    // The system can pause or resume audio without going through our buttons: a phone call or another
    // app taking audio focus, headphones unplugged, the notification, lock screen or a Bluetooth button.
    // Without this the on-screen button, progress saving and the rewind-on-resume would drift from reality.
    useEffect(() => {
        if (!currentTrackRef.current) return;
        if (nativePlaying) {
            if (!isPlayingRef.current) {
                // Resumed from outside the app (or after an interruption ended).
                isPlayingRef.current = true;
                setState(prev => ({ ...prev, isPlaying: true }));
                startProgressTracking(currentTrackRef.current.id);
            }
            return;
        }
        if (!isPlayingRef.current) return;
        // Not playing can also mean loading or buffering, so only treat it as a pause when the player has
        // stayed paused and ready for a moment.
        const timer = setTimeout(() => {
            if (!isPlayingRef.current) return;
            if (playbackStateRef.current !== PlaybackState.Ready) return;
            pause();
        }, 1500);
        return () => clearTimeout(timer);
    }, [nativePlaying]);

    const clearPendingRating = () => {
        const finishedStoryId = state.pendingRatingStoryId;
        setState(prev => ({
            ...prev,
            pendingRatingStoryId: null,
            pendingRatingTitle:   null,
            pendingRatingArtwork: null,
        }));
        // Only jump to the finished story's page when nothing is playing. When
        // autoplay moved on to the next story, leave the player alone.
        // The Keep going sheet takes over from here when there are suggestions; it opens the story page
        // itself if there are none.
        if (finishedStoryId && !currentTrackRef.current && keepGoingStoryId !== finishedStoryId) {
            navigate('StoryScreen', { storyID: finishedStoryId, source: 'story_end' });
        }
    };

    const setPlaybackRate = async (rate: number) => {
        await audioEngine.setRate(rate);
        setState(prev => ({ ...prev, playbackRate: rate }));
    };

    const clearPlayError = () =>
        setState(prev => ({ ...prev, playError: null }));

    const clearTrack = async () => {
        await releaseEarlyFreeStory();
        setKeepGoingStoryId(null);
        setSleepTimer(null);
        stopProgressTracking();
        isPlayingRef.current    = false;
        currentTrackRef.current = null;
        lastPlayedStoryIdRef.current = null;
        playlistRef.current     = [];
        playlistIndexRef.current = -1;
        setHasNextTrack(false);
        setNextTrackInfo(null);
        await audioEngine.stop();
        setState({
            currentTrack:         null,
            isPlaying:            false,
            playbackRate:         1,
            playError:            null,
            isResuming:           false,
            pendingRatingStoryId: null,
            pendingRatingTitle: null,
            pendingRatingArtwork: null,
        });
    };

    // Used when a one-off story finishes with nothing left to autoplay — fully
// closes the player (both expanded and mini views disappear, since both are
// gated on currentTrack), but preserves any pending rating info so the
// rating modal — rendered independently of the player's track state —
// keeps working correctly afterward.
    const closePlayerAfterCompletion = async () => {
        setSleepTimer(null);
        stopProgressTracking();
        isPlayingRef.current    = false;
        currentTrackRef.current = null;
        lastPlayedStoryIdRef.current = null;
        playlistRef.current     = [];
        playlistIndexRef.current = -1;
        setHasNextTrack(false);
        setNextTrackInfo(null);
        await audioEngine.stop();
        setState(prev => ({
            ...prev,
            currentTrack: null,
            isPlaying:    false,
            playbackRate: 1,
            playError:    null,
            // pendingRating* fields intentionally preserved
        }));
    };

    const setSleepTimer = async (minutes: number | 'end' | null) => {
        if (sleepTimerRef.current)    clearTimeout(sleepTimerRef.current);
        if (sleepIntervalRef.current) clearInterval(sleepIntervalRef.current);
        if (sleepFadeRef.current)     clearTimeout(sleepFadeRef.current);
        sleepTimerRef.current    = null;
        sleepIntervalRef.current = null;
        sleepFadeRef.current     = null;
        audioEngine.cancelFade();
        setSleepMinutesLeft(null);
        sleepEndRef.current = false;
        setSleepEndOfStory(false);

        if (minutes === 'end') {
            sleepEndRef.current = true;
            setSleepEndOfStory(true);
            return;
        }
        if (!minutes) return;

        setSleepMinutesLeft(minutes);

        sleepIntervalRef.current = setInterval(() => {
            setSleepMinutesLeft(prev => {
                if (prev === null || prev <= 1) {
                    if (sleepIntervalRef.current) clearInterval(sleepIntervalRef.current);
                    return null;
                }
                return prev - 1;
            });
        }, 60 * 1000);

        // The last 30 seconds fade to silence instead of cutting off.
        const FADE_MS = 30 * 1000;
        const totalMs = minutes * 60 * 1000;
        sleepFadeRef.current = setTimeout(() => {
            if (isPlayingRef.current) audioEngine.fadeOutAndPause(FADE_MS);
        }, Math.max(0, totalMs - FADE_MS));

        sleepTimerRef.current = setTimeout(async () => {
            if (sleepIntervalRef.current) clearInterval(sleepIntervalRef.current);
            setSleepMinutesLeft(null);
            isPlayingRef.current = false;
            await audioEngine.pause();
            audioEngine.cancelFade();
            setState(prev => ({ ...prev, isPlaying: false }));
        }, totalMs);
    };

    // Is this story off limits for the current account? (Premium story on a free account, or erotic with it off.)
    // One story read and, only when needed, one genre read.
    const blockFor = async (story: any): Promise<StoryBlock> => {
        let genrePremium = false;
        if (!isPremiumRef.current && story && story.isPremium == null && story.primaryTagId) {
            try {
                const { data } = await client.models.Tag.get({ id: story.primaryTagId });
                genrePremium = data?.isPremiumGenre === true;
            } catch { /* treat as not premium: the story page still locks it */ }
        }
        return storyBlock(story, genrePremium, isPremiumRef.current, eroticEnabledRef.current, getFreeStatus());
    };

    // ── Playlist — filters erotic based on current settings ───────────────────
    // A WINDOW of the pinned list: the given track and the next pins after it (by sortOrder).
    // Never loads all pins, so it stays cheap with thousands. The track must be pinned to have a
    // "next"; otherwise the playlist is empty (same result as before: no next track).
    const PLAYLIST_WINDOW = 25;
    const loadPlaylist = async (trackId: string): Promise<any[]> => {
        try {
            const { userId } = await getCurrentUser();
            const mine = await findPinned(userId, trackId);
            if (!mine.length) {
                playlistRef.current = [];
                return [];
            }
            const anchor = (mine[0] as any).sortOrder ?? 0;
            const res: any = await (client.models.UserPinnedStory as any).listUserPinnedStoryByUserIdAndSortOrder(
                { userId, sortOrder: { ge: anchor } },
                { sortDirection: 'ASC', limit: PLAYLIST_WINDOW });
            const sorted = (res.data ?? []).filter((r: any) => !!r.storyId);

            const storyResults = await Promise.all(
                sorted.map((r: any) => client.models.Story.get({ id: r.storyId }))
            );
            const stories = storyResults.map(r => r.data).filter(Boolean);

            const authorIds = [...new Set(stories.map((s: any) => s.authorId).filter(Boolean))];
            const authorResults = await Promise.all(
                authorIds.map((id: string) => client.models.Author.get({ id }))
            );
            const authorMap: Record<string, string> = {};
            authorResults.forEach(r => {
                if (r.data?.id && r.data?.name) authorMap[r.data.id] = r.data.name;
            });

            const withAuthors = stories
                .map((s: any) => ({
                    ...s,
                    authorName: authorMap[s.authorId ?? ''] ?? '',
                }))
                .filter((s: any) => {
                    if (s.isErotic !== 'true') return true;             // always include non-erotic
                    if (!eroticEnabledRef.current) return false;         // erotic disabled: exclude
                    if (!eroticInPlaylistRef.current) return false;      // erotic not in playlist: exclude
                    return true;
                });
            // Pinned Premium stories are skipped when the account is no longer Premium.
            const blocks = await Promise.all(withAuthors.map((s: any) => blockFor(s)));
            const enriched = withAuthors.filter((_: any, i: number) => blocks[i] !== 'premium');

            playlistRef.current = enriched;
            return enriched;
        } catch (err) {
            console.error('loadPlaylist error:', err);
            return [];
        }
    };

    const playNext = async () => {
        const nextIndex = playlistIndexRef.current + 1;
        if (nextIndex >= playlistRef.current.length) return;
        const next = playlistRef.current[nextIndex];
        if (!next) return;
        Analytics.noteSource(next.id, 'next');
        await playTrack({
            id:      next.id,
            title:   next.title ?? '',
            url:     next.audioUri ?? '',
            artwork: next.imageUri ?? '',
            artist:  next.authorName ?? '',
        });
    };

    useEffect(() => {
        const unsubscribe = Hub.listen('auth', ({ payload }) => {
            if (payload.event === 'signedOut') { clearTrack(); resetFreeStory(); void listening.reset(); }
        });
        return () => {
            stopProgressTracking();
            if (sleepTimerRef.current)    clearTimeout(sleepTimerRef.current);
            if (sleepIntervalRef.current) clearInterval(sleepIntervalRef.current);
            if (sleepFadeRef.current)     clearTimeout(sleepFadeRef.current);
            unsubscribe();
        };
    }, []);

    // The listening record: send what has played when the app goes to the background, and send anything still waiting
    // (offline listening, a killed app) when it opens again or comes back.
    useEffect(() => {
        void listening.flush();
        const sub = AppState.addEventListener('change', () => { void listening.flush(); });
        return () => sub.remove();
    }, []);

    return (
        <PlayerContext.Provider
            value={{
                state,
                playTrack,
                pause,
                resume,
                setPlaybackRate,
                clearPlayError,
                clearPendingRating,
                keepGoingStoryId,
                dismissKeepGoing: () => setKeepGoingStoryId(null),
                clearTrack,
                sleepMinutesLeft,
                sleepEndOfStory,
                setSleepTimer,
                hasNextTrack,
                nextTrackInfo,
                playNext,
                playTrackAt,
            }}
        >
            {children}
        </PlayerContext.Provider>
    );
};

export const usePlayer = () => useContext(PlayerContext);