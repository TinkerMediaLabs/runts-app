import Constants from 'expo-constants';
import { resolveMatureContent } from './matureContentRule';

// Whether this build contains the mature (erotica) section at all.
//
// Store builds ship without it: Apple (guideline 1.1.4) and Google Play restrict sexual content, so the first public
// releases hide the whole section. It comes back later as a normal store update with the age rating changed.
//
// Rule: production is OFF, development and staging are ON, unless MATURE_CONTENT=true|false overrides it (the override
// is how production turns it on later, and how dev previews the store build: `MATURE_CONTENT=false npx expo start`).
// The default comes from APP_ENV, which scripts/eas-update-safe.sh and the EAS profiles already set per environment, so
// an OTA update to production cannot switch it on by accident.
const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;

export const MATURE_CONTENT_ENABLED: boolean = resolveMatureContent(extra.APP_ENV, extra.MATURE_CONTENT);
