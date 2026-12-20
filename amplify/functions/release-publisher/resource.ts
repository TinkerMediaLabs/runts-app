import { defineFunction } from '@aws-amplify/backend';

// Every 5 minutes: puts due scheduled stories live (see core.ts and specs section 102d).
export const releasePublisher = defineFunction({
  name: 'release-publisher',
  entry: './handler.ts',
  resourceGroupName: 'data',
  schedule: 'every 5m',
  timeoutSeconds: 120,
});
