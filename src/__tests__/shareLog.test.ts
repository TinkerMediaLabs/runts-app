import { cleanStoryId } from '../../amplify/functions/share-log/core';

describe('cleanStoryId', () => {
  it('accepts normal ids', () => {
    expect(cleanStoryId('f68825ac-233a-4555-ac03-115038e9e717')).toBe('f68825ac-233a-4555-ac03-115038e9e717');
    expect(cleanStoryId('  abc_123 ')).toBe('abc_123');
  });
  it('rejects anything that could not be a story id', () => {
    for (const bad of ['', '   ', 'a#b', 'a/b', 'x'.repeat(65), undefined, null, 5, { a: 1 }]) expect(cleanStoryId(bad)).toBeNull();
  });
});
