import { incrementListens } from '../functions/increment-listens/resource';
import { eroticPin } from '../functions/erotic-pin/resource';
import { uploadUrl } from '../functions/upload-url/resource';
import { deleteAccount } from '../functions/delete-account/resource';
import { claimFreePremium } from '../functions/claim-free-premium/resource';
import { freeStory } from '../functions/free-story/resource';
import { listenReport } from '../functions/listen-report/resource';
import { creatorPool } from '../functions/creator-pool/resource';
import { creatorAdmin } from '../functions/creator-admin/resource';
import { creatorPortal } from '../functions/creator-portal/resource';
import { creatorSubmissions } from '../functions/creator-submissions/resource';
import { audioLinks } from '../functions/audio-links/resource';
import { commentWrite } from '../functions/comment-write/resource';
import { shareLog } from '../functions/share-log/resource';
import { carPass } from '../functions/car-pass/resource';
import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

const schema = a.schema({

  // ── User ──────────────────────────────────────────────────────────────────
  User: a
    .model({
      id: a.id().required(),
      type: a.string(),
      name: a.string(),
      profilePicUri: a.string(),
      birthdate: a.date(),                      // older accounts; new accounts give an age instead (below)
      age: a.integer(),                        // the age the person gave at sign-up
      ageEnteredOn: a.date(),                  // the day they gave it; the age moves on from there (see lib/age.ts)
      isPublisher: a.boolean(),
      plan: a.string(),
      onboardingComplete: a.boolean(),
      preferredTagIds: a.string().array(),   // up to 3 genres picked at onboarding; seeds Home
      preferredMoodTagIds: a.string().array(), // up to 3 mood tag ids picked in the taste picker (the daily prompt can change them)
      preferredLengths: a.string().array(),    // PickerOption keys for the lengths they like (e.g. 'short', 'medium')
      tasteVersion: a.integer(),               // bumped each time the picker is saved; lets the app tell 'never asked' from 'asked'
      // Story connections
      pinnedStories: a.hasMany('UserPinnedStory', 'userId'),
      finishedStories: a.hasMany('UserFinishedStory', 'userId'),
      inProgressStories: a.hasMany('UserInProgressStory', 'userId'),
      // New connections
      ratings: a.hasMany('UserRating', 'userId'),
      reactions: a.hasMany('UserReaction', 'userId'),
      comments: a.hasMany('Comment', 'userId'),
      favoritedStories: a.hasMany('UserFavoritedStory', 'userId'),
      followedAuthors: a.hasMany('UserFollowedAuthor', 'userId'),
      followedNarrators: a.hasMany('UserFollowedNarrator', 'userId'),
      totalListenSeconds: a.integer(),
      totalStoriesFinished: a.integer(), 
      followedAuthorCount: a.integer(),   // maintained by follow-count-aggregator (stream on UserFollowedAuthor)
      followedNarratorCount: a.integer(), // same Lambda, stream on UserFollowedNarrator
      bookmarks: a.hasMany('UserBookmark', 'userId'),
    })
    .authorization(allow => [allow.owner()]),

  // ── PickerOption ──────────────────────────────────────────────────────────
  // Choices the taste picker offers that are not tags. Today: story lengths ('length'). A length option covers a
  // range of 15-minute bands (Story duration / 900, see StoryTag.durationBand), so editing a cutoff is a CMS edit,
  // not a release. `key` is stable once created (users store it); the label can change freely.
  PickerOption: a
    .model({
      id: a.id().required(),
      kind: a.string().required(),   // 'length'
      key: a.string().required(),    // stable id stored on the user, e.g. 'short'
      label: a.string().required(),  // e.g. 'Short and sweet'
      subtitle: a.string(),          // e.g. 'Under 15 minutes'
      minBand: a.integer(),          // lowest 15-minute band included (0 = under 15 min)
      maxBand: a.integer(),          // highest band included
      sortOrder: a.integer().required(),
      enabled: a.boolean(),          // false hides it from the picker (null counts as on)
    })
    .secondaryIndexes(index => [
      index('kind').sortKeys(['sortOrder']).name('byKindAndOrder'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── UserPinnedStory (join table) ──────────────────────────────────────────
  UserPinnedStory: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      pinnedAt: a.datetime(),
      sortOrder: a.integer(),
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['sortOrder']).name('byUserIdAndSortOrder'),
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserFinishedStory (join table) ────────────────────────────────────────
  UserFinishedStory: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      finishedAt: a.datetime(),
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['finishedAt']).name('byUserAndFinishedAt'),
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserInProgressStory (join table) ──────────────────────────────────────
  UserInProgressStory: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      progressSeconds: a.integer(),
      lastListenedAt: a.datetime(),
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['lastListenedAt']).name('byUserAndLastListened'),
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserRating ────────────────────────────────────────────────────────────
  // One record per user per story (upsert pattern). Lambda aggregates into
  // Story.avgRating and Story.numRatings via DynamoDB stream.
  // Ratings >= 8 trigger auto-add to UserFavoritedStory.
  UserRating: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      rating: a.integer().required(),    // 1–10
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      // Look up "has this user rated this story?" in O(1)
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
      index('userId').sortKeys(['rating']).name('byUserAndRating'),
    ])
    // Owner only. Nobody else can read a person's ratings or reactions; totals come from Story and StoryReactionCount.
    .authorization(allow => [allow.owner()]),

  // ── UserReaction ──────────────────────────────────────────────────────────
  // One record per user per story (upsert pattern). Lambda aggregates into
  // StoryReactionCount via DynamoDB stream. Handles MODIFY (reaction change)
  // by decrementing old type and incrementing new type.
  UserReaction: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      // One of: shocked | frustrated | sad | reflective | touched | amused |
      //         scared | bored | uninterested | thrilled | confused | tense
      reaction: a.string().required(),
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      // Look up "has this user reacted to this story?" in O(1)
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
    ])
    // Owner only. Nobody else can read a person's ratings or reactions; totals come from Story and StoryReactionCount.
    .authorization(allow => [allow.owner()]),

  // ── Comment ───────────────────────────────────────────────────────────────
  // Users can add, edit, and delete their own comments.
  // Lambda increments/decrements Story.numComments via DynamoDB stream.
  // Max 500 chars enforced in UI.
Comment: a
  .model({
    userId: a.string().required(),
    storyId: a.string().required(),
    content: a.string().required(),
    userName: a.string(),              // ← add this
    createdAt: a.datetime(),
    hiddenAt: a.datetime(),            // set while a heavily reported comment is hidden for review (see CommentFlag)
    story: a.belongsTo('Story', 'storyId'),
    user: a.belongsTo('User', 'userId'),
  })
  .secondaryIndexes(index => [
    index('storyId').sortKeys(['createdAt']).name('byStoryAndCreatedAt'),
    index('userId').sortKeys(['createdAt']).name('byUserAndCreatedAt'),   // account cleanup (user-cleanup)
  ])
  .authorization(allow => [
    // Comments are created and edited only through the postComment / editComment mutations (functions/comment-write),
    // which check the author, length, word filter and posting rate. The author can still read and delete their own.
    allow.owner().to(['read', 'delete']),
    allow.authenticated().to(['read']),
    allow.group('admin').to(['read', 'update', 'delete']),   // moderation: remove reported comments, or restore a hidden one, from the CMS
  ]),

  // ── CommentReport ─────────────────────────────────────────────────────────
  // A listener reporting a comment. Keeps a snapshot of the comment so moderators can still see what
  // was reported after it is edited or deleted. userId is the reporter. Moderators list open reports
  // through byStatusAndCreatedAt (never a scan).
  CommentReport: a
    .model({
      userId: a.string().required(),           // reporter
      commentId: a.string().required(),
      storyId: a.string().required(),
      commentContent: a.string(),
      commentUserId: a.string(),
      commentUserName: a.string(),
      reason: a.string().required(),           // spam | harassment | inappropriate | other
      status: a.string().required(),           // open | reviewed
      createdAt: a.datetime(),
    })
    .secondaryIndexes(index => [
      index('status').sortKeys(['createdAt']).name('byStatusAndCreatedAt'),
      index('userId').sortKeys(['commentId']).name('byUserAndComment'),   // no duplicate reports; account cleanup
    ])
    .authorization(allow => [
      allow.owner().to(['create', 'read']),
      allow.group('admin').to(['read', 'update', 'delete']),
    ]),

  // ── CommentFlag ───────────────────────────────────────────────────────────
  // One row per reported comment (id = the comment id), kept by functions/report-intake: how many different people
  // reported it, why, and the comment's real text (admin-only, so hidden text is not readable by listeners). At 3
  // reporters the comment is hidden from listeners until a moderator reviews it. The review record (who, when, what
  // was decided) is written by the CMS. A new report after a review reopens the row with a fresh count.
  CommentFlag: a
    .model({
      storyId: a.string(),
      commentUserId: a.string(),
      commentUserName: a.string(),
      originalContent: a.string(),
      reportCount: a.integer(),
      reasons: a.string(),                 // e.g. "harassment, spam"
      status: a.string().required(),       // open | reviewed
      firstReportedAt: a.datetime(),
      lastReportedAt: a.datetime(),
      hidden: a.boolean(),
      hiddenAt: a.datetime(),
      reviewedBy: a.string(),
      reviewedAt: a.datetime(),
      outcome: a.string(),                 // dismissed | restored | comment_deleted | comment_deleted_muted | all_comments_deleted
    })
    .secondaryIndexes(index => [
      index('status').sortKeys(['firstReportedAt']).name('byStatusAndFirstReported'),
    ])
    .authorization(allow => [allow.group('admin')]),

  // ── CommentBan ────────────────────────────────────────────────────────────
  // A listener whose commenting a moderator has turned off. id = that person's user id (so comment-write can look
  // them up with one read and there is no index). `until` empty means permanent. Admins only: app users cannot
  // read or change it, so a banned person cannot lift their own ban.
  CommentBan: a
    .model({
      userName: a.string(),
      reason: a.string(),
      until: a.datetime(),
      bannedAt: a.datetime(),
      bannedBy: a.string(),
    })
    .authorization(allow => [allow.group('admin')]),

  // ── UserBlock ─────────────────────────────────────────────────────────────
  // A listener hiding another listener's comments. userId is the blocker.
  UserBlock: a
    .model({
      userId: a.string().required(),
      blockedUserId: a.string().required(),
      blockedUserName: a.string(),
      createdAt: a.datetime(),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['blockedUserId']).name('byUserAndBlocked'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserFavoritedStory ────────────────────────────────────────────────────
  // Auto-populated by rating-aggregator Lambda when rating >= 8.
  // Auto-removed when rating is updated to < 8.
  // Powers the Favorites tab in playlist.tsx.
  UserFavoritedStory: a
    .model({
      userId: a.string().required(),
      storyId: a.string().required(),
      favoritedAt: a.datetime(),
      story: a.belongsTo('Story', 'storyId'),
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['favoritedAt']).name('byUserAndFavoritedAt'),
      index('userId').sortKeys(['storyId']).name('byUserAndStory'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserFollowedAuthor ────────────────────────────────────────────────────
  UserFollowedAuthor: a
    .model({
      userId: a.string().required(),
      authorId: a.string().required(),
      followedAt: a.datetime(),
      notify: a.boolean(),       // new-story push for this author; missing counts as ON. Plain field (no index).
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['authorId']).name('byUserAndAuthor'),
      index('userId').sortKeys(['followedAt']).name('byUserAndFollowedAt'),  // ← add
      index('authorId').name('byAuthorId'),   // followers of an author (notify-new-story)
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserFollowedNarrator ──────────────────────────────────────────────────
  // A listener following a narrator. Same shape as UserFollowedAuthor. This is a NEW table, so adding it (indexes
  // included) never recreates anything; the three indexes are decided up front so none is added later:
  //   byUserAndNarrator    is this narrator followed by this person (and account deletion)
  //   byUserAndFollowedAt  the Following > Narrators list, newest first
  //   byNarratorId         followers of a narrator, for the new-story notification
  UserFollowedNarrator: a
    .model({
      userId: a.string().required(),
      narratorId: a.string().required(),
      followedAt: a.datetime(),
      notify: a.boolean(),       // new-story push for this narrator; missing counts as ON. Plain field (no index).
      user: a.belongsTo('User', 'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['narratorId']).name('byUserAndNarrator'),
      index('userId').sortKeys(['followedAt']).name('byUserAndFollowedAt'),
      index('narratorId').name('byNarratorId'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── UserFollowedTag ───────────────────────────────────────────────────────
  // A listener following a genre (any tag). One row per person and tag. This is a NEW table, so adding it (indexes
  // included) never recreates anything. The three indexes are everything the feature will need, decided up front so
  // an index is never added to this table later (that would delete and recreate it):
  //   byUserAndTag        is this tag followed by this person (and account deletion)
  //   byUserAndFollowedAt the My Tags list, newest first; the Home row and For You read it too
  //   byTagId             followers of a tag, for the new-story notification fan-out
  UserFollowedTag: a
    .model({
      userId: a.string().required(),
      tagId: a.string().required(),
      followedAt: a.datetime(),
      notify: a.boolean(),   // new-story push for this tag; switched per tag in app settings. Missing counts as ON.
      lastSeenAt: a.datetime(), // when the person last opened this tag's page; a story newer than this (or than followedAt) shows the "new stories" dot
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['tagId']).name('byUserAndTag'),
      index('userId').sortKeys(['followedAt']).name('byUserAndFollowedAt'),
      index('tagId').name('byTagId'),
    ])
    .authorization(allow => [allow.owner()]),

  // ── StoryReactionCount ────────────────────────────────────────────────────
  // One record per storyId + reactionType. Written exclusively by
  // reaction-aggregator Lambda via DynamoDB SDK (atomic ADD). Read by app
  // via AppSync to display top 4 reactions on story detail screen.
  StoryReactionCount: a
    .model({
      storyId: a.string().required(),
      reactionType: a.string().required(),
      count: a.integer(),
    })
    .secondaryIndexes(index => [
      // Fetch top 4 reactions for a story sorted by count DESC
      index('storyId').sortKeys(['count']).name('byStoryAndCount'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── Publisher ─────────────────────────────────────────────────────────────
  Publisher: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      bio: a.string(),
      profilePicUri: a.string(),
      website: a.string(),
      numPublished: a.integer(),
      authors: a.hasMany('Author', 'publisherId'),
      stories: a.hasMany('Story', 'publisherId'),
    })
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── Author ────────────────────────────────────────────────────────────────
  Author: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      nameLower: a.string(),   // lowercase name — sort key for byName index
      searchPk: a.string(),    // constant 'ALL' — partition key for byName index
      profilePicUri: a.string(),
      bio: a.string(),
      publisherId: a.string(),
      primaryGenres: a.string().array(),   // ← add this — array of tag IDs
      // Optional links shown as a row of icons on the profile (blank = not shown).
      website: a.string(),
      email: a.string(),
      facebook: a.string(),
      instagram: a.string(),
      twitter: a.string(),
      youtube: a.string(),
      tiktok: a.string(),
      reddit: a.string(),
      deviantArt: a.string(),
      filmFreeway: a.string(),
      publisher: a.belongsTo('Publisher', 'publisherId'),
      stories: a.hasMany('Story', 'authorId'),
    })
    .secondaryIndexes(index => [
      index('searchPk').sortKeys(['nameLower']).name('byName'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

      // ── Narrator ──────────────────────────────────────────────────────────────
  Narrator: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      nameLower: a.string(),   // lowercase name — sort key for byName index
      searchPk: a.string(),    // constant 'ALL' — partition key for byName index
      profilePicUri: a.string(),
      bio: a.string(),
      // Optional links shown as a row of icons on the profile (blank = not shown).
      website: a.string(),
      email: a.string(),
      facebook: a.string(),
      instagram: a.string(),
      twitter: a.string(),
      youtube: a.string(),
      tiktok: a.string(),
      reddit: a.string(),
      deviantArt: a.string(),
      filmFreeway: a.string(),
      stories: a.hasMany('StoryNarrator', 'narratorId'),
    })
    .secondaryIndexes(index => [
      index('searchPk').sortKeys(['nameLower']).name('byName'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── Story ─────────────────────────────────────────────────────────────────
  // CHANGED: added avgRating, numRatings, numComments (all optional — safe
  // to add to existing DynamoDB table, existing items unaffected).
  Story: a
    .model({
      id: a.id().required(),
      type: a.string(),
      licenseType: a.string(),    // 'public_domain' | 'runts_exclusive' | 'licensed' | 'other'
      isPremium:   a.boolean().default(false),
      previewUri:  a.string(),   // a short (30 s) preview clip under stories/previews/, so free listeners never need the full audio of a premium story
      title: a.string().required(),
      titleLower: a.string(),   // lowercase title — sort key for title-prefix search
      liveTagId: a.string(),    // = primaryTagId while live==='true', otherwise absent (sparse). Maintained by tag-index-sync.
      liveYear: a.string(),     // = "<publishedYear>" while live==='true' ("<year>E" if erotic), otherwise absent (sparse). Maintained by tag-index-sync.
      narratorNames: a.string().array(),   // denormalized by the CMS on save (no join at read time)
      audioUri: a.string(),
      summary: a.string(),
      description: a.string(),
      credit: a.string(),
      imageUri: a.string(),
      duration: a.integer(),
      numListens: a.integer(),
      nsfw: a.string(),
      live: a.string(),
      isErotic: a.string().default('false'),
      transcript: a.string(),
      spiceRating: a.integer(),
      publishedAt: a.string(),
      publishedYear: a.integer(), 
      liveAt: a.string(),   // exact go-live moment (ISO, UTC); starts the Creator Pool 28-day window. Set by the CMS (Publish now) or release-publisher. Blank on older stories: use publishedAt. Not indexed.
      // Aggregates — written by Lambdas, read by app
      avgRating: a.float(),
      numRatings: a.integer(),
      numComments: a.integer(),
      // Foreign keys
      authorId: a.string(),
      publisherId: a.string(),
      primaryTagId: a.string(),
      secondaryTagId: a.string(),
      storyFormat: a.enum(['SHORT_STORY', 'NOVELLA', 'FLASH_FICTION']),
      sequenceNumber: a.integer(),
      sceneCount: a.integer(),   // picture-book scenes; set by the CMS. App only queries StoryScene when > 0.
      previewStartSeconds: a.integer(),   // where the app's 30-second Preview begins; blank = the app default (60 s). Set in the CMS.
      poolPayeeId: a.string(),    // Creator Pool: who is paid for this story (a CreatorPayee id); blank = Runts-owned, Runts keeps its share
      poolAudioBy: a.string(),    // Creator Pool: 'AUTHOR' (the author supplied the finished audio, counts 1.25 times) or 'RUNTS'
      universeId: a.string(),
      pov: a.enum(['THIRD_PERSON', 'SECOND_PERSON', 'FIRST_PERSON', 'MULTIPLE_POV']),
      narrationType: a.enum(['AI', 'HUMAN', 'MIXED']),
      contentWarnings: a.string().array(),
      tone: a.enum([
        'FUNNY', 'DARK', 'SUSPENSEFUL', 'WHIMSICAL', 'ROMANTIC',
        'EERIE', 'THOUGHT_PROVOKING', 'HOPEFUL', 'MELANCHOLIC', 'ADVENTUROUS',
      ]),
      // Relations
      author: a.belongsTo('Author', 'authorId'),
      universe: a.belongsTo('Universe', 'universeId'),
      narrators: a.hasMany('StoryNarrator', 'storyId'),
      publisher: a.belongsTo('Publisher', 'publisherId'),
      tags: a.hasMany('StoryTag', 'storyId'),
      pinnedBy: a.hasMany('UserPinnedStory', 'storyId'),
      finishedBy: a.hasMany('UserFinishedStory', 'storyId'),
      inProgressBy: a.hasMany('UserInProgressStory', 'storyId'),
      // New relations
      ratings: a.hasMany('UserRating', 'storyId'),
      reactions: a.hasMany('UserReaction', 'storyId'),
      comments: a.hasMany('Comment', 'storyId'),
      favoritedBy: a.hasMany('UserFavoritedStory', 'storyId'),
      bookmarks: a.hasMany('UserBookmark', 'storyId'),
      scenes: a.hasMany('StoryScene', 'storyId'),
    })
    .secondaryIndexes(index => [
      index('live').sortKeys(['publishedAt']).name('byLiveAndPublishedAt'),
      index('live').sortKeys(['numListens']).name('byLiveAndListens'),
      index('live').sortKeys(['duration']).name('byLiveAndDuration'),
      index('live').sortKeys(['titleLower']).name('byLiveAndTitle'),
      index('isErotic').sortKeys(['publishedAt']).name('byEroticAndPublishedAt'),
      index('liveTagId').sortKeys(['publishedAt']).name('byLiveTagAndPublishedAt'),
      index('liveTagId').sortKeys(['numListens']).name('byLiveTagAndListens'),
      index('liveTagId').sortKeys(['duration']).name('byLiveTagAndDuration'),
      index('liveYear').sortKeys(['publishedAt']).name('byLiveYearAndPublishedAt'),
      index('authorId').sortKeys(['publishedAt']).name('byAuthorAndPublishedAt'),
      index('universeId').sortKeys(['publishedAt']).name('byUniverseAndPublishedAt'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── StoryStats ────────────────────────────────────────────────────────────
  // Single row (id 'GLOBAL') maintained by story-stats-aggregator; CMS reads it for chip counts.
  StoryStats: a
    .model({
      id: a.id().required(),
      live: a.integer().default(0),
      draft: a.integer().default(0),
      erotic: a.integer().default(0),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── StoryListenBuffer ─────────────────────────────────────────────────────
  // One row per story (id = storyId). increment-listens bumps `count`; listens-aggregator folds the
  // stream into Story.numListens in batches so plays never write the Story row directly.
  StoryListenBuffer: a
    .model({
      id: a.id().required(),
      count: a.integer().default(0),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── EroticPin ─────────────────────────────────────────────────────────────
  // id = userId. Holds the salted PIN hash and the wrong-guess counter for the account-level erotic
  // content PIN. Only the erotic-pin Lambda reads or writes it (raw DynamoDB); no app user can.
  EroticPin: a
    .model({
      id: a.id().required(),
      hash: a.string(),
      salt: a.string(),
      failedAttempts: a.integer(),
      lockedUntil: a.integer(),
      updatedAt: a.integer(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  CommentWriteResult: a.customType({
    id: a.string().required(),
    content: a.string().required(),
    userName: a.string().required(),
    createdAt: a.string().required(),
  }),

  EroticPinResult: a.customType({
    ok: a.boolean().required(),
    pinSet: a.boolean().required(),
    error: a.string(),
    attemptsLeft: a.integer(),
    lockedUntil: a.integer(),
  }),

  // ── ListenDedupe ──────────────────────────────────────────────────────────
  // id = `${userId}#${storyId}`; expiresAt (epoch seconds) is the table TTL attribute. Limits a
  // user to one counted listen per story per hour.
  ListenDedupe: a
    .model({
      id: a.id().required(),
      expiresAt: a.integer(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── Tag ───────────────────────────────────────────────────────────────────
  Tag: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      nameLower: a.string(),
      searchPk: a.string(),     // 'REGULAR' | 'EROTIC' (partition per erotic flag)
      primaryFlag: a.string(),  // 'true' | 'false' mirror of isPrimary (index keys must be strings)
      isPrimary: a.boolean(),
      isPremiumGenre: a.boolean().default(false),
      storyCount: a.integer().default(0),
      color: a.string(),
      icon: a.string(),
      imageUri: a.string(),
      tileImageUri: a.string(),
      heroImageUri: a.string(),
      description: a.string(),
      useHeroLayout: a.boolean().default(false),
      isErotic: a.boolean().default(false),
      latestStoryAt: a.datetime(),   // publish date of the newest live story with this tag. Written by tag-insights (every 3h), only when it changes.
      // What kind of tag this is, beyond genre. Absent = ordinary genre tag. Values: 'setting' (where a story
      // takes place), 'mood' (what the listener is in the mood for; drives the daily picker), 'tone' (how the
      // story reads), 'universe' (a shared world). Indexed (byTypeAndName, byTypeAndOrder) so the CMS and the app can
      // list the tags of one type. Both indexes are sparse: genre tags have no type and are not in them.
      tagType: a.string(),
      sortOrder: a.integer(),        // order within its type (moods in the picker, lowest first)
      pickerEnabled: a.boolean(),    // mood tags: false hides it from the picker (null counts as on)
      stories: a.hasMany('StoryTag', 'tagId'),
      
    })
    .secondaryIndexes(index => [
      index('searchPk').sortKeys(['nameLower']).name('byName'),
      index('primaryFlag').sortKeys(['nameLower']).name('byPrimaryAndName'),
      index('tagType').sortKeys(['nameLower']).name('byTypeAndName'),
      index('tagType').sortKeys(['sortOrder']).name('byTypeAndOrder'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

      // ── Universe ──────────────────────────────────────────────────────────────
  Universe: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      nameLower: a.string(),   // lowercase name — sort key for byName index
      searchPk: a.string(),    // constant 'ALL' — partition key for byName index
      stories: a.hasMany('Story', 'universeId'),
    })
    .secondaryIndexes(index => [
      index('searchPk').sortKeys(['nameLower']).name('byName'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

    // ── UserBookmark ──────────────────────────────────────────────────────────
  UserBookmark: a
    .model({
      userId:          a.string().required(),
      storyId:         a.string().required(),
      positionSeconds: a.integer().required(),
      name:            a.string(),
      createdAt:       a.datetime(),
      story: a.belongsTo('Story', 'storyId'),
      user:  a.belongsTo('User',  'userId'),
    })
    .secondaryIndexes(index => [
      index('userId').sortKeys(['createdAt']).name('byUserAndCreatedAt'),
    ])
    .authorization(allow => [allow.owner()]),


  // ── User Device ────────────────────────────────
  UserDevice: a.model({
    userId:    a.string().required(),
    pushToken: a.string().required(),
    platform:  a.string().required(),  // 'ios' | 'android'
    updatedAt: a.datetime(),
    // Per-kind push preferences for this device. Plain fields (no index), so they never recreate the table.
    muteAuthors: a.boolean(),          // UNUSED since Nov 18 (author pushes are switched per author on UserFollowedAuthor.notify); kept only so older builds still validate
    lastAuthorPushStoryId: a.string(), // the last story this device was sent an author push for; written by notify-new-story so a repeated delivery of the same story is skipped
    lastNarratorPushStoryId: a.string(), // same, for the narrator push; written by notify-new-story
    lastGenrePushAt: a.datetime(),     // when this person last got a genre push; written by notify-new-story to cap them at one a day
  })
  .secondaryIndexes(index => [
    index('userId').name('byUserId'),
  ])
  .authorization(allow => [
      allow.owner(),
  ]),

    // ── StoryNarrator (join table for many-to-many) ────────────────────────────
  StoryNarrator: a
    .model({
      storyId: a.string().required(),
      narratorId: a.string().required(),
      liveNarratorId: a.string(),   // = narratorId while the story is live, otherwise absent (sparse). Maintained by tag-index-sync.
      publishedAt: a.datetime(),    // copy of Story.publishedAt (sort key for the live-narrator index)
      story: a.belongsTo('Story', 'storyId'),
      narrator: a.belongsTo('Narrator', 'narratorId'),
    })
    .secondaryIndexes(index => [
      index('storyId').name('byStoryId'),
      index('narratorId').name('byNarratorId'),
      // "Live stories of a narrator, newest first" (the narrator page), the same way Story has byAuthorAndPublishedAt.
      index('liveNarratorId').sortKeys(['publishedAt']).name('byLiveNarratorAndPublishedAt'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── StoryScene (picture-book images that change at set points in the audio) ──
  // One query on byStoryAndStart returns a story's scenes in time order (CMS caps ~60 per story).
  // The current scene is derived from playback position: the last scene whose startSeconds <= position.
  StoryScene: a
    .model({
      storyId: a.string().required(),
      startSeconds: a.integer().required(),
      imageUri: a.string().required(),   // S3 key: stories/{storyId}/scenes/{n}.jpg
      altText: a.string(),
      story: a.belongsTo('Story', 'storyId'),
    })
    .secondaryIndexes(index => [
      index('storyId').sortKeys(['startSeconds']).name('byStoryAndStart'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── HomeSection: one list on the Home screen, edited in the CMS ────────────
  // The CMS decides WHICH lists appear, in what order, with what title and settings. What each type
  // does (the query behind it) lives in the app: forYou, continueListening, becauseYou, genres,
  // newStories, featuredAuthor, handPicked, trending. The app skips types it does not know.
  // A handful of rows (tens, never thousands); the index just keeps them ordered.
  HomeSection: a
    .model({
      layoutPk: a.string().required(),      // constant 'HOME' — partition key for byLayoutAndOrder
      type: a.string().required(),
      title: a.string(),                    // overrides the type's default title
      blurb: a.string(),                    // featuredAuthor: short line under the author's name
      sortOrder: a.integer().required(),    // lowest first
      enabled: a.boolean(),                 // false hides it (null counts as on)
      startsAt: a.datetime(),               // optional schedule; the app checks these when it loads the layout
      endsAt: a.datetime(),
      limit: a.integer(),                   // how many stories / rows to show
      authorId: a.string(),                 // featuredAuthor
      storyIds: a.string().array(),         // handPicked, in display order
      windowDays: a.integer(),              // trending: look at the last N days (2 to 7)
      tagIds: a.string().array(),           // tag home 'related genres': genres to pin first, in order
      hideTagIds: a.string().array(),       // tag home 'related genres': genres never to show
    })
    .secondaryIndexes(index => [
      index('layoutPk').sortKeys(['sortOrder']).name('byLayoutAndOrder'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── AppSetting: a few app-wide settings, edited in the CMS ─────────────────
  // One row per setting; the id is the setting's name. Currently 'premiumFreeUntil': an ISO date; the free
  // Premium offer (claimFreePremium) can be claimed until then, and is closed when the row is missing.
  // A handful of rows (tens at most), read by key.
  AppSetting: a
    .model({
      id: a.id().required(),
      value: a.string(),
      note: a.string(),
    })
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // ── PremiumAudio: the audio files of premium stories (one row per file, id = the file path, e.g. stories/audio/x.mp3) ──
  // Kept in step with Story.isPremium and Story.audioUri by the tag-index-sync stream function. The audio-links function
  // looks up just the files a request names (a direct read by key, no index), and only signs a premium file for someone
  // with Premium. A separate small table on purpose: adding an index to Story would delete and recreate that table.
  PremiumAudio: a
    .model({
      id: a.id().required(),
      storyId: a.string(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── PremiumClaim: who has used the free Premium offer (one row per person, id = their user id) ──
  // Written only by the claim-free-premium function (conditionally, so it can happen once). Nobody reads or
  // writes it from the app; the claim result comes back from the mutation.
  PremiumClaim: a
    .model({
      id: a.id().required(),
      claimedAt: a.string(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read', 'delete']),
    ]),

  // ── FreeStory: each person's one free story (one row per person, id = their user id) ──
  // Written only by the audio-links function (when they press play on a story with their slot open) and the free-story
  // function (finish / release). Nobody reads or writes it from the app; the app asks the freeStory mutation instead.
  // See functions/free-story/core.ts for the rule. Times are milliseconds since 1970.
  FreeStory: a
    .model({
      id: a.id().required(),
      storyId: a.string(),
      audioPath: a.string(),
      startedAt: a.float(),
      finishedAt: a.float(),
      releaseCount: a.integer(),
      lastReleaseAt: a.float(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read', 'delete']),
    ]),

  // ── ListenMonth / ListenDay: the listening record the Creator Pool is calculated from (see functions/listen-report) ──
  // ListenMonth: one row per person, story and month. id = `${userId}#${storyId}#${month}` (month = "2026-12", UTC).
  // `sittings` is JSON text: sitting id to seconds played. Written only by the listen-report function; the monthly calculation
  // reads every row of a month with a scan (no month index on purpose: one month value would be a hot partition).
  // The byUserId index lets account deletion remove a person's rows (user-cleanup).
  ListenMonth: a
    .model({
      id: a.id().required(),
      userId: a.string().required(),
      storyId: a.string().required(),
      month: a.string().required(),
      sittings: a.string(),
      totalSeconds: a.integer(),
      version: a.integer(),
      expiresAt: a.integer(),   // table TTL attribute (epoch seconds): about 14 months after the month the row belongs to
    })
    .secondaryIndexes(index => [
      index('userId').name('byUserId'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  // CarListenState: where a person's car playback of one story was at its last 15-second tick, so the next tick can tell how much
  // was really listened (see functions/car-progress/ticks.ts, specs section 87). id = `${userId}#${storyId}`. expiresAt is the
  // table TTL (epoch seconds): rows vanish about two days after the last tick. Written only by the car-progress function.
  CarListenState: a
    .model({
      id: a.id().required(),
      userId: a.string().required(),
      storyId: a.string().required(),
      lastTs: a.float(),          // device clock of the last tick, milliseconds (too big for a 32-bit integer)
      lastPos: a.float(),
      sittingId: a.string(),
      seconds: a.float(),
      reported: a.integer(),
      expiresAt: a.integer(),
    })
    .secondaryIndexes(index => [
      index('userId').name('byUserId'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  // ListenDay: seconds a person has had counted today (all stories), id = `${userId}#${day}`. Limits one person to 16 hours a
  // day. expiresAt (epoch seconds) is the table TTL attribute, so rows disappear on their own after about 3 days.
  ListenDay: a
    .model({
      id: a.id().required(),
      seconds: a.integer(),
      expiresAt: a.integer(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── StoryPoolMonth / PoolApplied: Creator Pool running totals (see functions/pool-aggregator, specs section 86) ──
  // StoryPoolMonth: one row per story and month. id = `${storyId}#${month}`. qualified = qualified listens (each listener counted at most
  // 3 sittings per story per month), seconds = total listened. Written only by pool-aggregator. byMonth lets the month-end run read
  // one month without touching listener rows. PoolApplied: "this batch was applied" markers (exactly-once); they expire by TTL.
  StoryPoolMonth: a
    .model({
      id: a.id().required(),
      storyId: a.string().required(),
      month: a.string().required(),
      qualified: a.integer(),   // v1: qualified sittings (up to 3 per listener); kept for the audit and history
      seconds: a.integer(),
      // v2 (specs 102e). The "Win" counters are the part that happened inside the story's first 28 days (decided when counted).
      listeners: a.integer(),      // distinct qualified listeners
      listenersWin: a.integer(),
      ratingsN: a.integer(),       // ratings from qualified listeners (one per account, latest value)
      ratingsSum: a.integer(),
      ratingsNWin: a.integer(),
      ratingsSumWin: a.integer(),
      commenters: a.integer(),     // qualified listeners with at least one visible comment
      commentersWin: a.integer(),
      sharers: a.integer(),        // qualified listeners who shared (one per account)
      sharersWin: a.integer(),
    })
    .secondaryIndexes(index => [
      index('month').sortKeys(['storyId']).name('byMonth'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  // PoolActivityMonth: one row per person, story and month with their rating, visible comments and share, and a ledger of what is
  // already counted in StoryPoolMonth (specs 102e). Written only by the pool-activity function and the share-log function, only with
  // UpdateItem. `commentIds` (a DynamoDB string set of visible comment ids) is not declared here on purpose: nothing reads this table
  // through AppSync. Account deletion removes the rows (user-cleanup); the totals keep what was counted.
  PoolActivityMonth: a
    .model({
      id: a.id().required(),
      userId: a.string().required(),
      storyId: a.string().required(),
      month: a.string().required(),
      rating: a.integer(),
      ratedAt: a.string(),
      commentedAt: a.string(),
      shared: a.integer(),
      sharedAt: a.string(),
      counted: a.string(),     // JSON ledger, see functions/pool-activity/core.ts
    })
    .secondaryIndexes(index => [
      index('userId').name('byUserId'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  PoolApplied: a
    .model({
      id: a.id().required(),
      expiresAt: a.integer(),
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── Creator Pool: payees and monthly runs (see functions/creator-pool and specs section 86) ──
  // CreatorPayee: a person or company paid from the pool. Holds NO tax numbers or bank details (those stay with the payout provider),
  // only whether they are in place.
  CreatorPayee: a
    .model({
      id: a.id().required(),
      name: a.string().required(),
      authorId: a.string(),
      email: a.string(),
      agreementSignedAt: a.string(),
      taxOnFile: a.boolean().default(false),
      payoutReady: a.boolean().default(false),
      note: a.string(),
      loginEmail: a.string(),     // portal login (set by the creatorAdmin invite action)
      invitedAt: a.string(),
    })
    .authorization(allow => [
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),
  // CreatorLogin: which payee a portal sign-in belongs to. id = the Cognito user's sub. Written only by the creatorAdmin function.
  CreatorLogin: a
    .model({
      id: a.id().required(),
      payeeId: a.string().required(),
      email: a.string(),
      invitedAt: a.string(),
    })
    .secondaryIndexes(index => [index('payeeId').name('byPayee')])
    .authorization(allow => [allow.group('admin').to(['read'])]),
  // PayeeStory: the stories a payee is paid for (id = payeeId#storyId), so the portal finds a creator's stories without scanning
  // the Story table. Kept in step with Story.poolPayeeId in one transaction by the creatorAdmin function.
  PayeeStory: a
    .model({
      id: a.id().required(),
      payeeId: a.string().required(),
      storyId: a.string().required(),
    })
    .secondaryIndexes(index => [index('payeeId').name('byPayee')])
    .authorization(allow => [allow.group('admin').to(['read'])]),
  // Submission: a creator's story draft, private until Runts accepts it and seeds a Story in the CMS (specs section 93). It is never a Story.
  // Written only by the creatorSubmissions and creatorAdmin functions; admins can read it. Status: DRAFT, SUBMITTED, IN_REVIEW, CHANGES_REQUESTED,
  // ACCEPTED, IN_PRODUCTION, DECLINED, WITHDRAWN. The text and files live in storage under submissions/{payeeId}/{id}/ (never in this table).
  // NEW TABLE: its two indexes are final before the first production deploy (changing an index on a table with data recreates the table).
  Submission: a
    .model({
      id: a.id().required(),
      payeeId: a.string().required(),
      status: a.string().required(),
      title: a.string(),
      summary: a.string(),
      format: a.string(),
      pov: a.string(),
      genre: a.string(),                 // the author's primary genre idea (plain text; Runts chooses the real tags)
      secondaryGenre: a.string(),
      mood: a.string(),
      tone: a.string(),
      setting: a.string(),
      tags: a.string().array(),          // sub-tag ideas
      universe: a.string(),
      contentWarnings: a.string().array(),
      isErotic: a.boolean(),
      aiDisclosure: a.string(),           // HUMAN | AI_ASSISTED | AI_GENERATED: how the text was written
      rightsConfirmed: a.boolean(),
      rightsConfirmedAt: a.string(),
      termsVersion: a.string(),
      authorNote: a.string(),
      version: a.integer(),               // number of saved text versions (v1.txt, v2.txt ...); also the guard against two saves at once
      textKey: a.string(),
      words: a.integer(),
      originalKey: a.string(),            // the uploaded .docx or .txt, kept as submitted
      originalKind: a.string(),
      coverKey: a.string(),
      storyId: a.string(),                // set when Runts creates the Story from this submission
      createdIso: a.string().required(),
      submittedAt: a.string(),
    })
    .secondaryIndexes(index => [
      index('payeeId').sortKeys(['createdIso']).name('byPayee'),
      index('status').sortKeys(['submittedAt']).name('byStatus'),
    ])
    .authorization(allow => [allow.group('admin').to(['read'])]),
  // SubmissionEvent: the history of one submission (one row per status change, with the note the author sees). Append only.
  SubmissionEvent: a
    .model({
      id: a.id().required(),
      submissionId: a.string().required(),
      at: a.string().required(),
      actor: a.string().required(),       // creator | admin
      kind: a.string().required(),        // submitted, resubmitted, withdrawn, review_started, changes_requested, declined, accepted, in_production
      fromStatus: a.string(),
      toStatus: a.string(),
      note: a.string(),
      version: a.integer(),
    })
    .secondaryIndexes(index => [index('submissionId').sortKeys(['at']).name('bySubmission')])
    .authorization(allow => [allow.group('admin').to(['read'])]),
  // ScheduledRelease: a story queued to go live at a set time (id = storyId, so a story has at most one). Written by the CMS;
  // release-publisher (every 5 minutes) puts due PENDING rows live and marks them DONE or FAILED. See specs section 102d.
  ScheduledRelease: a
    .model({
      id: a.id().required(),
      storyId: a.string().required(),
      title: a.string(),            // copy of the story title, for the queue screen
      goLiveAt: a.string().required(),   // ISO UTC, e.g. 2026-12-21T01:00:00.000Z (Sunday 7 pm Central)
      status: a.string().required(),     // PENDING | DONE | FAILED | CANCELLED
      note: a.string(),             // why it failed, or "published" / "already live"
      doneAt: a.string(),
    })
    .secondaryIndexes(index => [
      index('status').sortKeys(['goLiveAt']).name('byStatusAndGoLiveAt'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),

  // PayeeDocument: a signed document kept for a payee (today: the signed license PDF). The file is in the private S3 prefix
  // creator-agreements/{payeeId}/ (never readable from the app; the creator-admin function hands the CMS short-lived links).
  // Holds no tax forms, tax numbers or bank details: those are never stored in the app. Rows are never deleted by the app.
  PayeeDocument: a
    .model({
      id: a.id().required(),
      payeeId: a.string().required(),
      kind: a.string().required(),        // license | other
      fileName: a.string().required(),    // the name shown in the CMS
      key: a.string().required(),         // S3 key
      signedAt: a.string(),               // YYYY-MM-DD, when both sides signed (license)
      note: a.string(),
      uploadedAt: a.string().required(),
      uploadedBy: a.string(),
    })
    .secondaryIndexes(index => [index('payeeId').sortKeys(['uploadedAt']).name('byPayee')])
    .authorization(allow => [allow.group('admin').to(['read'])]),
  // AuthorEmailLog: one row per email sent to an author. id = a key for the event that caused it ("sub#<event id>", "payout#<id>", ...), so a
  // retried stream record never sends twice. Written only by the author-email function. No ids of listeners; nothing here is money.
  AuthorEmailLog: a
    .model({
      id: a.id().required(),
      kind: a.string().required(),
      payeeId: a.string().required(),
      sentAt: a.string().required(),
    })
    .authorization(allow => [allow.group('admin').to(['read'])]),

  // PoolRun: one per month (id = "2026-11"). status: computing -> draft -> approved. Written only by the creatorPool function.
  // Money is in whole cents (floats hold whole numbers exactly far beyond any real amount).
  PoolRun: a
    .model({
      id: a.id().required(),
      month: a.string().required(),
      status: a.string().required(),
      netRevenueCents: a.float(),
      poolBp: a.integer(),
      poolCents: a.float(),
      totalUnits: a.float(),
      runtsKeepsCents: a.float(),
      unallocatedCents: a.float(),
      storyCount: a.integer(),
      payeeCount: a.integer(),
      computedAt: a.string(),
      approvedAt: a.string(),
      approvedBy: a.string(),
      // Formula v2 (Creator Pool v2): absent on runs made with formula 1.
      formulaVersion: a.integer(),
      paramsJson: a.string(),             // every setting the run used (core2 ParamsV2), so a month can always be explained
      newStoryPoolCents: a.float(),
      bonusPoolCents: a.float(),
      listeningBaseCents: a.float(),
      newStoryPaidCents: a.float(),
      bonusPaidCents: a.float(),
      listeningCents: a.float(),          // includes the unspent money rolled in from the two bonus layers
      unspentNewCents: a.float(),
      unspentBonusCents: a.float(),
      bandsJson: a.string(),              // per band: stories, points, share, Listening and bonus money
    })
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  PoolStoryLine: a
    .model({
      id: a.id().required(),
      month: a.string().required(),
      storyId: a.string().required(),
      payeeId: a.string(),
      audioBy: a.string(),
      qualified: a.float(),
      weightUnits: a.float(),
      amountCents: a.float(),
      // Formula v2 (absent on formula 1 lines)
      band: a.string(),
      listeners: a.integer(),
      ratingsN: a.integer(),
      ratingsSum: a.integer(),
      commenters: a.integer(),
      sharers: a.integer(),
      pointsMicro: a.float(),             // points in millionths (1,000,000 = 1 point)
      windowEndsThisMonth: a.boolean(),
      windowListeners: a.integer(),
      windowRatingsN: a.integer(),
      windowRatingsSum: a.integer(),
      windowComments: a.integer(),
      windowShares: a.integer(),
      newStoryCents: a.float(),
      bonusCents: a.float(),
      bonusPlace: a.integer(),            // 0 = none, 1-3 = place in the band
      listeningCents: a.float(),
    })
    .secondaryIndexes(index => [
      index('month').sortKeys(['storyId']).name('byMonth'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),
  PoolStatement: a
    .model({
      id: a.id().required(),
      month: a.string().required(),
      payeeId: a.string().required(),
      earnedCents: a.float(),
      carriedInCents: a.float(),
      payableCents: a.float(),
      status: a.string(),                 // payable | carried | held
      heldReasons: a.string().array(),
      carriedOutCents: a.float(),
      storyIds: a.string().array(),
    })
    .secondaryIndexes(index => [
      index('month').sortKeys(['payeeId']).name('byMonth'),
      index('payeeId').sortKeys(['month']).name('byPayee'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // Payout: one record per statement actually paid (id = statement id, "2026-11#payeeId"). Written only by the creatorPool function.
  // Voided payments are kept, marked, never deleted. Money is in whole cents.
  Payout: a
    .model({
      id: a.id().required(),
      month: a.string().required(),
      payeeId: a.string().required(),
      amountCents: a.float(),
      method: a.string(),                 // paypal | wise | bank | other
      reference: a.string(),
      paidOn: a.string(),                 // YYYY-MM-DD, the day the money was sent
      recordedAt: a.string(),
      recordedBy: a.string(),
      voidedAt: a.string(),
      voidedBy: a.string(),
      voidReason: a.string(),
      history: a.string().array(),        // earlier voided records of this statement (JSON)
    })
    .secondaryIndexes(index => [index('payeeId').sortKeys(['month']).name('byPayee')])
    .authorization(allow => [allow.group('admin').to(['read'])]),

  // ── StoryListenDay ────────────────────────────────────────────────────────
  // Plays per story per UTC day (id = `${day}#${storyId}`, day = YYYY-MM-DD). listens-aggregator adds to it
  // in the same batches that update Story.numListens, so a play costs no extra write at play time.
  // trending-snapshot reads one day at a time (byDay) and deletes rows older than about a week.
  StoryListenDay: a
    .model({
      id: a.id().required(),
      day: a.string().required(),
      storyId: a.string().required(),
      count: a.integer().default(0),
    })
    .secondaryIndexes(index => [
      index('day').name('byDay'),
    ])
    .authorization(allow => [
      allow.group('admin').to(['read']),
    ]),

  // ── TrendingSnapshot ──────────────────────────────────────────────────────
  // One row per window: id = 'd2' ... 'd7' (the last N days). The top stories with their play counts,
  // rewritten hourly by trending-snapshot. The app reads one row, so Trending costs the same at any scale.
  TrendingSnapshot: a
    .model({
      id: a.id().required(),
      windowDays: a.integer(),
      storyIds: a.string().array(),
      counts: a.integer().array(),
      computedAt: a.string(),
    })
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['read']),
    ]),

  // ── TagInsight ────────────────────────────────────────────────────────────
  // One row per tag (id = tagId), written by two scheduled jobs and only read by the app:
  //  - tag-insights (every few hours): liveCount, related genres with how many live stories they share,
  //    and the newest stories shared with the top few related genres (sharedJson = {tagId: [storyIds]}).
  //  - trending-snapshot (hourly): this tag's most-played stories of the last 7 days.
  // The Tag Home screen reads this single row to decide its size-based layout and its related-genre rows.
  TagInsight: a
    .model({
      id: a.id().required(),
      liveCount: a.integer(),
      relatedTagIds: a.string().array(),
      relatedCounts: a.integer().array(),
      sharedJson: a.string(),
      computedAt: a.string(),
      trendingStoryIds: a.string().array(),
      trendingCounts: a.integer().array(),
      trendingAt: a.string(),
      // Discover lists. A copy of the genre's name, and `listFlag` = 'REGULAR' only for subgenres (not primary, not
      // erotic) that have at least one live story, so the three indexes below hold nothing else (sparse).
      // listens7 = plays of the genre's stories in the last 7 days (kept by the hourly trending job).
      name: a.string(),
      nameLower: a.string(),
      listFlag: a.string(),
      listens7: a.integer(),
      listens7At: a.string(),
    })
    .secondaryIndexes(index => [
      index('listFlag').sortKeys(['nameLower']).name('byListName'),
      index('listFlag').sortKeys(['listens7']).name('byListListens'),
      index('listFlag').sortKeys(['liveCount']).name('byListCount'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['read']),
    ]),

  // ── StoryTag (join table for many-to-many) ────────────────────────────────
  StoryTag: a
    .model({
      storyId: a.string().required(),
      tagId: a.string().required(),
      liveTagId: a.string(),      // = tagId while the story is live, otherwise absent (sparse). Maintained by tag-index-sync.
      publishedAt: a.datetime(),  // copy of Story.publishedAt (sort key for the live-tag index)
      durationBand: a.integer(),  // floor(Story.duration / 900): the story's length in 15-minute steps. Maintained by tag-index-sync.
      liveTagBand: a.string(),    // `${tagId}#${durationBand}` while the story is live, otherwise absent (sparse). Maintained by tag-index-sync.
      story: a.belongsTo('Story', 'storyId'),
      tag: a.belongsTo('Tag', 'tagId'),
    })
    .secondaryIndexes(index => [
      index('storyId').name('byStoryId'),
      index('tagId').name('byTagId'),
      index('liveTagId').sortKeys(['publishedAt']).name('byLiveTagAndPublishedAt'),
      index('liveTagBand').sortKeys(['publishedAt']).name('byLiveTagBandAndPublishedAt'),
    ])
    .authorization(allow => [
      allow.authenticated().to(['read']),
      allow.guest().to(['read']),
      allow.group('admin').to(['create', 'update', 'delete', 'read']),
    ]),
  incrementListenCount: a
    .mutation()
    .arguments({ storyId: a.string().required() })
    .returns(a.boolean())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(incrementListens)),
  manageEroticPin: a
    .mutation()
    .arguments({
      action: a.string().required(),   // 'status' | 'verify' | 'set' | 'remove'
      pin: a.string(),
      newPin: a.string(),
    })
    .returns(a.ref('EroticPinResult'))
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(eroticPin)),
  // CMS uploads go through a short-lived link only admins can request (see functions/upload-url).
  getUploadUrl: a
    .mutation()
    .arguments({
      key: a.string().required(),
      contentType: a.string().required(),
    })
    .returns(a.string())
    .authorization(allow => [allow.group('admin')])
    .handler(a.handler.function(uploadUrl)),
  // Post or edit a comment. The author comes from the sign-in; length, word filter and posting rate are checked
  // on the server (see functions/comment-write). `anonymous` posts as "Anonymous" instead of the profile name.
  postComment: a
    .mutation()
    .arguments({
      storyId: a.string().required(),
      content: a.string().required(),
      anonymous: a.boolean(),
    })
    .returns(a.ref('CommentWriteResult'))
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(commentWrite)),
  // The app calls this when a signed-in person shares a story (Creator Pool v2: one share per person, story and month).
  logShare: a
    .mutation()
    .arguments({ storyId: a.string().required() })
    .returns(a.boolean())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(shareLog)),
  editComment: a
    .mutation()
    .arguments({
      id: a.string().required(),
      content: a.string().required(),
    })
    .returns(a.ref('CommentWriteResult'))
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(commentWrite)),
  // Signed 7-day CDN links for story audio (see functions/audio-links). Returns JSON: { expiresAt, links: [{ path, url }] }.
  getAudioLinks: a
    .mutation()
    .arguments({ paths: a.string().array().required(), storyIds: a.string().array(), startStoryId: a.string() })
    .returns(a.string())
    .authorization(allow => [allow.authenticated(), allow.guest()])
    .handler(a.handler.function(audioLinks)),
  // A 30-day "car pass" for the player library's own progress posts while the app is closed in a car (see functions/car-pass).
  getCarPass: a
    .mutation()
    .returns(a.string())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(carPass)),
  // The signed-in user deletes their own account: profile data first, then the sign-in account (see functions/delete-account).
  deleteMyAccount: a
    .mutation()
    .returns(a.boolean())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(deleteAccount)),
  // The signed-in person's free story: action 'status', 'finish' or 'release' (see functions/free-story). Returns JSON.
  freeStory: a
    .mutation()
    .arguments({ action: a.string().required(), storyId: a.string() })
    .returns(a.string())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(freeStory)),
  // The app reports how long a sitting of a story has played, in total so far (see functions/listen-report). Returns true when accepted.
  reportListening: a
    .mutation()
    .arguments({ storyId: a.string().required(), sittingId: a.string().required(), seconds: a.integer().required() })
    .returns(a.boolean())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(listenReport)),
  // Admins only: action 'run' (calculate the draft for a closed month from the net revenue, in whole cents) or 'approve' (lock a draft).
  // Returns JSON. See functions/creator-pool and specs section 86.
  // Admin actions for the creator portal: action 'invite' (payeeId, email) or 'setStoryPayee' (storyId, payeeId, audioBy).
  creatorAdmin: a
    .mutation()
    .arguments({ action: a.string().required(), payeeId: a.string(), email: a.string(), storyId: a.string(), audioBy: a.string(), submissionId: a.string(), op: a.string(), note: a.string(), kind: a.string(), fileName: a.string(), key: a.string(), signedAt: a.string() })
    .returns(a.string())
    .authorization(allow => [allow.group('admin')])
    .handler(a.handler.function(creatorAdmin)),
  // A creator's own earnings, for the creator portal. Returns JSON.
  creatorPortal: a
    .query()
    .returns(a.string())
    .authorization(allow => [allow.group('creator')])
    .handler(a.handler.function(creatorPortal)),
  // A creator's own story submissions: action list | get | save | uploadUrl | submit | withdraw | discard. Returns JSON. See functions/creator-submissions.
  creatorSubmissions: a
    .mutation()
    .arguments({ action: a.string().required(), id: a.string(), input: a.string(), kind: a.string(), contentType: a.string(), note: a.string() })
    .returns(a.string())
    .authorization(allow => [allow.group('creator')])
    .handler(a.handler.function(creatorSubmissions)),
  creatorPool: a
    .mutation()
    .arguments({ action: a.string().required(), month: a.string(), netRevenueCents: a.float(), poolBp: a.integer(), payeeId: a.string(), method: a.string(), reference: a.string(), paidOn: a.string(), reason: a.string(), formula: a.integer(), paramsJson: a.string() })
    .returns(a.string())
    .authorization(allow => [allow.group('admin')])
    .handler(a.handler.function(creatorPool)),
  // The signed-in user claims 3 free months of Premium, once, while the offer is open (see functions/claim-free-premium).
  // Returns 'granted', 'already_claimed' or 'offer_closed'.
  claimFreePremium: a
    .mutation()
    .returns(a.string())
    .authorization(allow => [allow.authenticated()])
    .handler(a.handler.function(claimFreePremium)),
});






export type Schema = ClientSchema<typeof schema>;

// Guests (not signed in) can read the public catalog only. Everything personal stays signed-in only.
export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});