// The app's one listening reporter (see listenReporter.ts and specs 85.1), wired to the real storage and the server call.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { createListenReporter } from './listenReporter';
import { newSittingId } from './listenSittings';

const client = generateClient<Schema>();

export const listening = createListenReporter({
  send: async r => {
    try {
      const res: any = await client.mutations.reportListening({ storyId: r.storyId, sittingId: r.sittingId, seconds: r.seconds });
      // Errors (offline, not signed in yet, server trouble): keep it and try later. true or false: the server answered.
      return res?.errors?.length || res?.data == null ? 'retry' : 'done';
    } catch {
      return 'retry';
    }
  },
  load: key => AsyncStorage.getItem(key),
  save: (key, value) => AsyncStorage.setItem(key, value),
  now: () => Date.now(),
  newId: newSittingId,
});
