import { recordListening } from './record';

// reportListening: the app says "this sitting of this story has now played `seconds` in total" (see core.ts, specs 85.1).
// The person comes from the verified sign-in, never from the request. Returns true when the report was accepted (including a
// harmless repeat) and false when it was refused (bad numbers, story not live, a limit reached), so the app can stop retrying.
export const handler = async (event: any): Promise<boolean> => {
  const userId = event.identity?.sub;
  if (!userId) throw new Error('Not signed in.');
  const month = process.env.LISTEN_MONTH_TABLE_NAME;
  const day = process.env.LISTEN_DAY_TABLE_NAME;
  const story = process.env.STORY_TABLE_NAME;
  if (!month || !day || !story) throw new Error('Listening record is not configured');

  return recordListening({ month, day, story }, {
    userId,
    storyId: event.arguments?.storyId,
    sittingId: event.arguments?.sittingId,
    seconds: event.arguments?.seconds,
    now: Date.now(),
  });
};
