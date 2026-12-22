'use strict';

// Who may use the publish function, and which websites may call it from a browser.
//
// A request is allowed when it carries a Cognito sign-in token (Authorization: Bearer ...) from the pool this function trusts
// and that person is in the "admin" group. Until the CMS sends the token, the old shared key (x-api-key) is still accepted;
// setting the environment variable REQUIRE_TOKEN=true switches the key off for good. The key was readable in the CMS web page,
// so it is only a stopgap.

const ADMIN_GROUP = 'admin';
const DEFAULT_ORIGINS = 'https://admin-staging.tinkermedia.net';

function allowedOrigins(env) {
    return (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(s => s.trim()).filter(Boolean);
}

// Only a listed website is echoed back; any other site gets no permission header, so its browser blocks the answer.
function corsHeaders(origin, env) {
    const h = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Headers': 'Content-Type,X-Api-Key,Authorization',
        'Access-Control-Allow-Methods': 'POST,OPTIONS',
        Vary: 'Origin',
    };
    if (origin && allowedOrigins(env).includes(origin)) h['Access-Control-Allow-Origin'] = origin;
    return h;
}

function header(headers, name) {
    if (!headers) return undefined;
    const key = Object.keys(headers).find(k => k.toLowerCase() === name);
    return key ? headers[key] : undefined;
}

function bearerToken(headers) {
    const m = /^Bearer\s+(\S+)$/i.exec(String(header(headers, 'authorization') ?? ''));
    return m ? m[1] : null;
}

let cachedVerifier;
function defaultVerifier(env) {
    if (!cachedVerifier) {
        const { CognitoJwtVerifier } = require('aws-jwt-verify');
        cachedVerifier = CognitoJwtVerifier.create({
            userPoolId: env.COGNITO_USER_POOL_ID,
            tokenUse: 'access',
            clientId: env.COGNITO_CLIENT_ID || null,
        });
    }
    return token => cachedVerifier.verify(token);
}

// Returns { ok: true, via } or { ok: false, status, error }. `verify` is injectable so the rule can be tested without Cognito.
async function authorize(event, env, verify) {
    const token = bearerToken(event.headers);
    if (token) {
        if (!env.COGNITO_USER_POOL_ID && !verify) return { ok: false, status: 401, error: 'Unauthorized' };
        let payload;
        try { payload = await (verify ?? defaultVerifier(env))(token); }
        catch { return { ok: false, status: 401, error: 'Unauthorized' }; }
        const groups = payload && payload['cognito:groups'];
        if (Array.isArray(groups) && groups.includes(ADMIN_GROUP)) return { ok: true, via: 'admin' };
        return { ok: false, status: 403, error: 'Admins only' };
    }
    if (String(env.REQUIRE_TOKEN).toLowerCase() === 'true') return { ok: false, status: 401, error: 'Unauthorized' };
    const key = header(event.headers, 'x-api-key');
    if (env.PUBLISH_API_KEY && key === env.PUBLISH_API_KEY) return { ok: true, via: 'key' };
    return { ok: false, status: 401, error: 'Unauthorized' };
}

module.exports = { authorize, corsHeaders, allowedOrigins, bearerToken, ADMIN_GROUP };
