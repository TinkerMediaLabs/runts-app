import { defineFunction } from '@aws-amplify/backend';

export const reportIntake = defineFunction({
  name: 'report-intake',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
