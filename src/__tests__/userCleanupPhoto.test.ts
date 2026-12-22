import { profilePhotoKey } from '../../amplify/functions/user-cleanup/photo';

describe('profilePhotoKey', () => {
  it('accepts an uploaded profile photo', () => {
    expect(profilePhotoKey('profile-pictures/us-east-2:abc-123/avatar.jpg')).toBe('profile-pictures/us-east-2:abc-123/avatar.jpg');
  });
  it('ignores web addresses from Google or Apple sign-in', () => {
    expect(profilePhotoKey('https://lh3.googleusercontent.com/a/photo')).toBeNull();
  });
  it('ignores anything outside profile-pictures', () => {
    expect(profilePhotoKey('stories/a/audio.mp3')).toBeNull();
    expect(profilePhotoKey('authors/a.jpg')).toBeNull();
    expect(profilePhotoKey('submissions/x/y.pdf')).toBeNull();
  });
  it('refuses path tricks', () => {
    expect(profilePhotoKey('profile-pictures/../stories/a.mp3')).toBeNull();
    expect(profilePhotoKey('profile-pictures/x/../../stories/a.mp3')).toBeNull();
    expect(profilePhotoKey('profile-pictures\\x\\a.jpg')).toBeNull();
  });
  it('refuses a folder, an empty part, or a missing value', () => {
    expect(profilePhotoKey('profile-pictures/')).toBeNull();
    expect(profilePhotoKey('profile-pictures/x')).toBeNull();
    expect(profilePhotoKey('profile-pictures//avatar.jpg')).toBeNull();
    expect(profilePhotoKey(null)).toBeNull();
    expect(profilePhotoKey(undefined)).toBeNull();
    expect(profilePhotoKey(42)).toBeNull();
  });
});
