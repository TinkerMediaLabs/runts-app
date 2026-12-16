import { defineFunction } from '@aws-amplify/backend';

export const reportReminder = defineFunction({
  name: 'report-reminder',
  entry: './handler.ts',
  resourceGroupName: 'data',
  schedule: 'every 6h',
  timeoutSeconds: 30,
});
