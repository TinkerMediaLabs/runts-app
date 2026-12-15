import { pickScheme, parseRoute, isShowable, coverPath, buildPage, esc, clip, minutesLabel, DEFAULT_ICON } from '../../amplify/functions/share-preview/preview';

const story = { id: 's1', title: 'The "Lantern" & Co', summary: 'A short <b>tale</b> of light.', authorId: 'a1', imageUri: 'stories/covers/s1.jpg', live: 'true', isErotic: 'false', duration: 1260 };

describe('parseRoute', () => {
  it('reads story and image paths', () => {
    expect(parseRoute('/story/abc-123')).toEqual({ kind: 'story', id: 'abc-123' });
    expect(parseRoute('/image/abc_123/')).toEqual({ kind: 'image', id: 'abc_123' });
  });
  it('rejects anything else', () => {
    expect(parseRoute('/')).toBeNull();
    expect(parseRoute(undefined)).toBeNull();
    expect(parseRoute('/story/')).toBeNull();
    expect(parseRoute('/story/a/b')).toBeNull();
    expect(parseRoute('/story/..%2Fx')).toBeNull();
    expect(parseRoute('/other/abc')).toBeNull();
    expect(parseRoute('/story/' + 'a'.repeat(65))).toBeNull();
  });
});

describe('isShowable and coverPath', () => {
  it('shows live, non-erotic stories with a title', () => {
    expect(isShowable(story)).toBe(true);
    expect(coverPath(story)).toBe('stories/covers/s1.jpg');
  });
  it('hides erotic, not-live and missing stories', () => {
    expect(isShowable({ ...story, isErotic: 'true' })).toBe(false);
    expect(isShowable({ ...story, live: 'false' })).toBe(false);
    expect(isShowable({ ...story, title: '' })).toBe(false);
    expect(isShowable(null)).toBe(false);
    expect(coverPath({ ...story, isErotic: 'true' })).toBeNull();
    expect(coverPath(null)).toBeNull();
  });
  it('only signs real cover paths', () => {
    expect(coverPath({ ...story, imageUri: 'stories/audio/x.mp3' })).toBeNull();
    expect(coverPath({ ...story, imageUri: 'stories/covers/../audio/x.mp3' })).toBeNull();
    expect(coverPath({ ...story, imageUri: 'https://evil.example/x.jpg' })).toBeNull();
    expect(coverPath({ ...story, imageUri: undefined })).toBeNull();
  });
});

describe('text helpers', () => {
  it('escapes html', () => { expect(esc(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;'); });
  it('clips long text with an ellipsis', () => {
    expect(clip('short', 10)).toBe('short');
    expect(clip('a'.repeat(50), 10)).toBe('aaaaaaaaa…');
    expect(clip('  many   spaces\nhere ', 50)).toBe('many spaces here');
  });
  it('words durations', () => {
    expect(minutesLabel(1260)).toBe('21 min');
    expect(minutesLabel(30)).toBe('under 1 min');
    expect(minutesLabel(0)).toBe('');
    expect(minutesLabel(undefined)).toBe('');
  });
});

describe('buildPage', () => {
  const base = { pageUrl: 'https://tinkermedia.net/runts/story/s1', imageUrl: 'https://x.example/image/s1', appLink: 'runts://story/s1' };
  it('puts the story in the link-preview tags, escaped', () => {
    const html = buildPage({ ...base, story, authorName: 'Jordan Reyes' });
    expect(html).toContain('<meta property="og:title" content="The &quot;Lantern&quot; &amp; Co by Jordan Reyes" />');
    expect(html).toContain('content="A short &lt;b&gt;tale&lt;/b&gt; of light."');
    expect(html).toContain('<meta property="og:image" content="https://x.example/image/s1" />');
    expect(html).toContain('summary_large_image');
    expect(html).toContain('href="runts://story/s1"');
    expect(html).not.toContain('<b>tale</b>');
  });
  it('shows only the generic card for an erotic or missing story', () => {
    for (const s of [{ ...story, isErotic: 'true' }, null]) {
      const html = buildPage({ ...base, story: s as any, authorName: 'Jordan Reyes' });
      expect(html).not.toContain('Lantern');
      expect(html).not.toContain('Jordan Reyes');
      expect(html).toContain(`content="${DEFAULT_ICON}"`);
      expect(html).toContain('og:title" content="Runts: short audio stories"');
    }
  });
});

describe('pickScheme', () => {
  it('accepts only the app schemes', () => {
    expect(pickScheme('runts-dev')).toBe('runts-dev');
    expect(pickScheme('runts-staging')).toBe('runts-staging');
    expect(pickScheme('runts')).toBe('runts');
  });
  it('falls back for anything else', () => {
    expect(pickScheme('javascript')).toBe('runts');
    expect(pickScheme('https')).toBe('runts');
    expect(pickScheme(undefined)).toBe('runts');
    expect(pickScheme('x', 'runts-dev')).toBe('runts-dev');
  });
});

describe('author and narrator preview pages', () => {
  const p = require('../../amplify/functions/share-preview/preview');
  it('routes /author, /narrator and /pic paths', () => {
    expect(p.parseRoute('/author/a1')).toEqual({ kind: 'profile', profile: 'author', id: 'a1' });
    expect(p.parseRoute('/narrator/n-1/')).toEqual({ kind: 'profile', profile: 'narrator', id: 'n-1' });
    expect(p.parseRoute('/pic/narrator/n1')).toEqual({ kind: 'pic', profile: 'narrator', id: 'n1' });
    expect(p.parseRoute('/story/s1')).toEqual({ kind: 'story', id: 's1' });
  });
  it('rejects bad ids and unknown kinds', () => {
    expect(p.parseRoute('/author/a b')).toBeNull();
    expect(p.parseRoute('/author/' + 'x'.repeat(65))).toBeNull();
    expect(p.parseRoute('/publisher/p1')).toBeNull();
    expect(p.parseRoute('/pic/story/s1')).toBeNull();
    expect(p.parseRoute('/author/a1/extra')).toBeNull();
  });
  it('signs only pictures under authors/ and narrators/', () => {
    expect(p.profilePicPath({ name: 'N', profilePicUri: 'narrators/n1/pic.jpg' })).toBe('narrators/n1/pic.jpg');
    expect(p.profilePicPath({ name: 'A', profilePicUri: 'authors/a1/pic.jpg' })).toBe('authors/a1/pic.jpg');
    expect(p.profilePicPath({ name: 'A', profilePicUri: 'stories/audio/x.mp3' })).toBeNull();
    expect(p.profilePicPath({ name: 'A', profilePicUri: 'narrators/../x.jpg' })).toBeNull();
    expect(p.profilePicPath({ name: '', profilePicUri: 'authors/a1/pic.jpg' })).toBeNull();
    expect(p.profilePicPath(null)).toBeNull();
  });
  it('shows the name, role and bio, and escapes them', () => {
    const html = p.buildProfilePage({ kind: 'narrator', profile: { name: 'Jane <b>Voice</b>', bio: 'Reads "late" stories' }, pageUrl: 'https://runts.app/narrator/n1', imageUrl: null, appLink: 'runts://narrator/n1' });
    expect(html).toContain('NARRATOR');
    expect(html).toContain('Jane &lt;b&gt;Voice&lt;/b&gt;');
    expect(html).not.toContain('<b>Voice</b>');
    expect(html).toContain('href="runts://narrator/n1"');
    expect(html).toContain('og:type" content="profile"');
  });
  it('shows only the generic Runts card for a missing profile', () => {
    const html = p.buildProfilePage({ kind: 'author', profile: null, pageUrl: 'https://runts.app/author/zz', imageUrl: 'https://x/pic', appLink: 'runts://author/zz' });
    expect(html).toContain('Short stories for your commute');
    expect(html).not.toContain('https://x/pic');
    expect(html).not.toContain('AUTHOR');
  });
});
