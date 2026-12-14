import { defineFunction } from '@aws-amplify/backend';

// Admin-only: invite a creator to the portal and set who is paid for a story (see core.ts and specs section 88).
export const creatorAdmin = defineFunction({
  name: 'creator-admin',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
