import { defineFunction } from '@aws-amplify/backend';

// Read-only data for the creator portal: one creator's own earnings, from their own sign-in (see core.ts and specs section 88).
export const creatorPortal = defineFunction({
  name: 'creator-portal',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
