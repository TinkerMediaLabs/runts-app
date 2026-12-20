import { defineFunction } from '@aws-amplify/backend';

// Creator Pool v2: ratings and comments from qualified listeners, folded into StoryPoolMonth (see core.ts and specs 102e).
export const poolActivity = defineFunction({
  name: 'pool-activity',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 60,
});
