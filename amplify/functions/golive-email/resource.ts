import { defineFunction } from '@aws-amplify/backend';

// Emails the creator (payee) when one of their stories goes live. Runs on the Story table stream. See specs section 102k.
export const goliveEmail = defineFunction({
  name: 'golive-email',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
