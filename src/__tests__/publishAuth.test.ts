// eslint-disable-next-line @typescript-eslint/no-var-requires
const { authorize, corsHeaders, bearerToken } = require('../../scripts/publish-lambda/auth');

const env = { PUBLISH_API_KEY: 'k-123', COGNITO_USER_POOL_ID: 'pool-1', ALLOWED_ORIGINS: 'https://admin-staging.tinkermedia.net, https://other.example' };
const admin = async () => ({ 'cognito:groups': ['admin'] });
const listener = async () => ({ 'cognito:groups': ['creator'] });
const nogroups = async () => ({});
const bad = async () => { throw new Error('expired'); };
const req = (headers: Record<string, string>) => ({ headers });

describe('publish authorize', () => {
  it('lets an admin with a valid token in', async () => {
    expect(await authorize(req({ authorization: 'Bearer abc' }), env, admin)).toEqual({ ok: true, via: 'admin' });
  });
  it('turns away a signed-in person who is not an admin (403)', async () => {
    expect(await authorize(req({ authorization: 'Bearer abc' }), env, listener)).toMatchObject({ ok: false, status: 403 });
    expect(await authorize(req({ authorization: 'Bearer abc' }), env, nogroups)).toMatchObject({ ok: false, status: 403 });
  });
  it('turns away a token that does not verify (401), even with the right shared key', async () => {
    expect(await authorize(req({ authorization: 'Bearer abc', 'x-api-key': 'k-123' }), env, bad)).toMatchObject({ ok: false, status: 401 });
  });
  it('accepts the old shared key only until REQUIRE_TOKEN is on', async () => {
    expect(await authorize(req({ 'x-api-key': 'k-123' }), env, admin)).toEqual({ ok: true, via: 'key' });
    expect(await authorize(req({ 'X-Api-Key': 'k-123' }), env, admin)).toEqual({ ok: true, via: 'key' });
    expect(await authorize(req({ 'x-api-key': 'k-123' }), { ...env, REQUIRE_TOKEN: 'true' }, admin)).toMatchObject({ ok: false, status: 401 });
  });
  it('turns away a wrong or missing key, and never matches when no key is configured', async () => {
    expect(await authorize(req({ 'x-api-key': 'nope' }), env, admin)).toMatchObject({ ok: false, status: 401 });
    expect(await authorize(req({}), env, admin)).toMatchObject({ ok: false, status: 401 });
    expect(await authorize({}, env, admin)).toMatchObject({ ok: false, status: 401 });
    expect(await authorize(req({}), { ...env, PUBLISH_API_KEY: undefined }, admin)).toMatchObject({ ok: false, status: 401 });
  });
  it('reads the bearer token from either header spelling', () => {
    expect(bearerToken({ Authorization: 'Bearer xyz' })).toBe('xyz');
    expect(bearerToken({ authorization: 'Basic xyz' })).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });
});

describe('publish CORS', () => {
  it('echoes back only a listed website', () => {
    expect(corsHeaders('https://admin-staging.tinkermedia.net', env)['Access-Control-Allow-Origin']).toBe('https://admin-staging.tinkermedia.net');
    expect(corsHeaders('https://other.example', env)['Access-Control-Allow-Origin']).toBe('https://other.example');
  });
  it('gives any other website no permission', () => {
    expect(corsHeaders('https://evil.example', env)['Access-Control-Allow-Origin']).toBeUndefined();
    expect(corsHeaders(undefined, env)['Access-Control-Allow-Origin']).toBeUndefined();
  });
  it('never uses a wildcard', () => {
    expect(Object.values(corsHeaders('https://evil.example', env))).not.toContain('*');
  });
});
