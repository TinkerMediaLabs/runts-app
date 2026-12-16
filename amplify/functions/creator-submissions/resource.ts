import { defineFunction } from '@aws-amplify/backend';

// A creator's own story submissions: save a draft, upload files, submit, withdraw (see core.ts and specs section 93).
export const creatorSubmissions = defineFunction({
  name: 'creator-submissions',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
