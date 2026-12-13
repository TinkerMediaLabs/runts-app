import { defineFunction } from '@aws-amplify/backend';

// Admin-only: calculate the monthly Creator Pool draft and approve it (see core.ts and specs section 86).
export const creatorPool = defineFunction({
  name: 'creator-pool',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 300,
});
