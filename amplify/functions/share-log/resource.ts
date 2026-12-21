import { defineFunction } from '@aws-amplify/backend';

// logShare mutation: records that a signed-in person shared a story, for Creator Pool v2 (one per person, story and month).
// See specs section 102e and functions/pool-activity.
export const shareLog = defineFunction({
  name: 'share-log',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 15,
});
