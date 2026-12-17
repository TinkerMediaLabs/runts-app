import { marshall } from '@aws-sdk/util-dynamodb';
import { HIDDEN_COMMENT_TEXT } from '../../amplify/functions/report-intake/core';

const mockSend = jest.fn();
const mockSns = jest.fn();
jest.mock('@aws-sdk/client-dynamodb', () => {
  const make = (name: string) => function (this: any, i: any) { this.__name = name; this.input = i; };
  return {
    DynamoDBClient: class { send = (c: any) => mockSend(c); },
    GetItemCommand: make('Get'), QueryCommand: make('Query'), UpdateItemCommand: make('Update'), DeleteItemCommand: make('Delete'),
  };
});
jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: class { send = (c: any) => mockSns(c); },
  PublishCommand: function (this: any, i: any) { this.input = i; },
}));

process.env.COMMENT_REPORT_TABLE_NAME = 'ReportT';
process.env.COMMENT_TABLE_NAME = 'CommentT';
process.env.COMMENT_FLAG_TABLE_NAME = 'FlagT';
process.env.MODERATION_TOPIC_ARN = 'arn:topic';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handler } = require('../../amplify/functions/report-intake/handler');

const record = (over: any = {}) => ({
  Records: [{
    eventName: 'INSERT',
    dynamodb: {
      ApproximateCreationDateTime: Date.parse('2026-12-16T20:00:00Z') / 1000,
      NewImage: marshall({ id: 'r1', commentId: 'c1', owner: 'rep1::alice', userId: 'rep1', reason: 'spam', status: 'open', ...over }),
    },
  }],
});

type World = { comment: any | null; flag?: any; addedCount?: number };
function world(w: World) {
  mockSend.mockReset(); mockSns.mockReset();
  mockSend.mockImplementation(async (c: any) => {
    const t = c.input?.TableName;
    if (c.__name === 'Get' && t === 'CommentT') return { Item: w.comment ? marshall(w.comment) : undefined };
    if (c.__name === 'Get' && t === 'FlagT') return { Item: w.flag };
    if (c.__name === 'Query') return { Items: [] };
    if (c.__name === 'Update' && t === 'FlagT' && c.input.ReturnValues === 'ALL_NEW') {
      return { Attributes: { reporterIds: { SS: Array.from({ length: w.addedCount ?? 2 }, (_, i) => `p${i}`) }, reasonSet: { SS: ['spam'] } } };
    }
    return {};
  });
}
const calls = (name: string, table?: string) =>
  mockSend.mock.calls.map(c => c[0]).filter((c: any) => c.__name === name && (!table || c.input.TableName === table));
const comment = { id: 'c1', userId: 'author', content: 'bad stuff', userName: 'Sam', storyId: 's1' };

describe('report-intake handler: flags and auto-hide', () => {
  it('starts a flag with one reporter and does not hide', async () => {
    world({ comment });
    await handler(record());
    const upd = calls('Update', 'FlagT');
    expect(upd).toHaveLength(1);
    expect(upd[0].input.UpdateExpression).toContain('reporterIds = :ids');
    expect(calls('Update', 'CommentT')).toHaveLength(0);
    expect(mockSns.mock.calls[0][0].input.Subject).not.toContain('hidden');
  });

  it('hides the comment when the third different person reports it', async () => {
    world({ comment, flag: marshall({ id: 'c1', status: 'open', hidden: false }), addedCount: 3 });
    await handler(record());
    const hide = calls('Update', 'CommentT');
    expect(hide).toHaveLength(1);
    expect(hide[0].input.ExpressionAttributeValues[':ph'].S).toBe(HIDDEN_COMMENT_TEXT);
    const flagUpdates = calls('Update', 'FlagT').map((c: any) => c.input.UpdateExpression);
    expect(flagUpdates.some((e: string) => e.includes('hidden = :tr'))).toBe(true);
    expect(mockSns.mock.calls[0][0].input.Subject).toContain('hidden after 3 reports');
  });

  it('does not hide again once it is hidden, and keeps the stored original text', async () => {
    world({ comment: { ...comment, content: HIDDEN_COMMENT_TEXT, hiddenAt: '2026-12-16T19:00:00Z' }, flag: marshall({ id: 'c1', status: 'open', hidden: true }), addedCount: 4 });
    await handler(record());
    expect(calls('Update', 'CommentT')).toHaveLength(0);
    const add = calls('Update', 'FlagT').find((c: any) => c.input.ReturnValues === 'ALL_NEW');
    expect(add.input.UpdateExpression).not.toContain('originalContent');
  });

  it('starts again from one after a review, so an earlier dismissal does not count', async () => {
    world({ comment, flag: marshall({ id: 'c1', status: 'reviewed', hidden: false }) });
    await handler(record());
    const upd = calls('Update', 'FlagT');
    expect(upd).toHaveLength(1);
    expect(upd[0].input.UpdateExpression).toContain('REMOVE hiddenAt, reviewedBy, reviewedAt, outcome');
    expect(calls('Update', 'CommentT')).toHaveLength(0);
  });

  it('drops a report on your own comment without touching the flag', async () => {
    world({ comment: { ...comment, userId: 'rep1' } });
    await handler(record());
    expect(calls('Delete')).toHaveLength(1);
    expect(calls('Update', 'FlagT')).toHaveLength(0);
    expect(mockSns).not.toHaveBeenCalled();
  });
});
