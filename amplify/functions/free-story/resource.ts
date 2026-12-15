import { defineFunction } from '@aws-amplify/backend';

// The free story status, finish and release actions for the signed-in person (starting happens in audio-links).
export const freeStory = defineFunction({
  name: 'free-story',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 10,
});
