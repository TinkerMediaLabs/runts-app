import { defineFunction } from '@aws-amplify/backend';

// Keeps the Creator Pool running totals (StoryPoolMonth) from the ListenMonth stream. See core.ts and specs section 86.
export const poolAggregator = defineFunction({
  name: 'pool-aggregator',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 60,
});
