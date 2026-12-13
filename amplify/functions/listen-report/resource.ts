import { defineFunction } from '@aws-amplify/backend';

// The listening record the Creator Pool is calculated from (see functions/listen-report/core.ts and specs 85.1).
export const listenReport = defineFunction({
  name: 'listen-report',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 10,
});
