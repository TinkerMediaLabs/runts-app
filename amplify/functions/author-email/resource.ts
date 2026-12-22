import { defineFunction } from '@aws-amplify/backend';

// Emails authors about their submissions, go-live dates, statements and payments, and sends the daily "one more thing" reminder.
// Runs on the SubmissionEvent, ScheduledRelease, PoolRun and Payout table streams plus a daily schedule. See specs section 102s.
export const authorEmail = defineFunction({
  name: 'author-email',
  entry: './handler.ts',
  resourceGroupName: 'data',
  schedule: 'every day',
  timeoutSeconds: 120,
});
