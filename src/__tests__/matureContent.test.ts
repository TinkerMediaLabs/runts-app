import { resolveMatureContent } from '../lib/matureContentRule';

describe('resolveMatureContent', () => {
    it('is off in production and on in development and staging by default', () => {
        expect(resolveMatureContent('production', undefined)).toBe(false);
        expect(resolveMatureContent('development', undefined)).toBe(true);
        expect(resolveMatureContent('staging', undefined)).toBe(true);
    });
    it('can be overridden either way, ignoring case and spaces', () => {
        expect(resolveMatureContent('production', 'true')).toBe(true);
        expect(resolveMatureContent('production', ' TRUE ')).toBe(true);
        expect(resolveMatureContent('staging', 'false')).toBe(false);
        expect(resolveMatureContent('development', 'False')).toBe(false);
    });
    it('ignores empty or unrecognised override values', () => {
        expect(resolveMatureContent('production', '')).toBe(false);
        expect(resolveMatureContent('production', 'yes')).toBe(false);
        expect(resolveMatureContent('staging', 'no')).toBe(true);
    });
});
