import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import { incrementListens } from './functions/increment-listens/resource';
import { ratingAggregator } from './functions/rating-aggregator/resource';
import { reactionAggregator } from './functions/reaction-aggregator/resource';
import { commentCounter } from './functions/comment-counter/resource';
import { tagCountAggregator } from './functions/tag-count-aggregator/resource';
import { storyStatsAggregator } from './functions/story-stats-aggregator/resource';
import { followCountAggregator } from './functions/follow-count-aggregator/resource';
import { tagIndexSync } from './functions/tag-index-sync/resource';
import { listensAggregator } from './functions/listens-aggregator/resource';
import { userCleanup } from './functions/user-cleanup/resource';
import { eroticPin } from './functions/erotic-pin/resource';
import { uploadUrl } from './functions/upload-url/resource';
import { trendingSnapshot } from './functions/trending-snapshot/resource';
import { tagInsights } from './functions/tag-insights/resource';
import { dataHealth } from './functions/data-health/resource';
import { deleteAccount } from './functions/delete-account/resource';
import { claimFreePremium } from './functions/claim-free-premium/resource';
import { audioLinks } from './functions/audio-links/resource';
import { freeStory } from './functions/free-story/resource';
import { listenReport } from './functions/listen-report/resource';
import { poolAggregator } from './functions/pool-aggregator/resource';
import { poolActivity } from './functions/pool-activity/resource';
import { shareLog } from './functions/share-log/resource';
import { creatorPool } from './functions/creator-pool/resource';
import { creatorAdmin } from './functions/creator-admin/resource';
import { creatorPortal } from './functions/creator-portal/resource';
import { creatorSubmissions } from './functions/creator-submissions/resource';
import { commentWrite } from './functions/comment-write/resource';
import { reportIntake } from './functions/report-intake/resource';
import { reportReminder } from './functions/report-reminder/resource';
import { releasePublisher } from './functions/release-publisher/resource';
import { goliveEmail } from './functions/golive-email/resource';
import { authorEmail } from './functions/author-email/resource';
import { carProgress } from './functions/car-progress/resource';
import { carPass } from './functions/car-pass/resource';
import { sharePreview } from './functions/share-preview/resource';
import { appleVerifyChallenge } from './functions/apple-auth/verify-challenge/resource';
import { applePreSignUp } from './functions/apple-auth/pre-signup/resource';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';

const backend = defineBackend({
  auth,
  data,
  storage,
  incrementListens,
  ratingAggregator,
  reactionAggregator,
  commentCounter,
  tagCountAggregator,
  storyStatsAggregator,
  followCountAggregator,
  tagIndexSync,
  listensAggregator,
  userCleanup,
  eroticPin,
  uploadUrl,
  trendingSnapshot,
  tagInsights,
  dataHealth,
  deleteAccount,
  claimFreePremium,
  audioLinks,
  freeStory,
  listenReport,
  poolAggregator,
  poolActivity,
  shareLog,
  creatorPool,
  creatorAdmin,
  creatorPortal,
  creatorSubmissions,
  sharePreview,
  commentWrite,
  reportIntake,
  reportReminder,
  releasePublisher,
  goliveEmail,
  authorEmail,
  carProgress,
  carPass,
  appleVerifyChallenge,
  applePreSignUp,
});

const storyTable         = backend.data.resources.tables['Story'];
const ratingTable        = backend.data.resources.tables['UserRating'];
const reactionTable      = backend.data.resources.tables['UserReaction'];
const commentTable       = backend.data.resources.tables['Comment'];
const faveTable          = backend.data.resources.tables['UserFavoritedStory'];
const reactionCountTable = backend.data.resources.tables['StoryReactionCount'];
const tagTable       = backend.data.resources.tables['Tag'];
const storyTagTable  = backend.data.resources.tables['StoryTag'];
const storyStatsTable = backend.data.resources.tables['StoryStats'];
const userTable        = backend.data.resources.tables['User'];
const storyNarratorTable = backend.data.resources.tables['StoryNarrator'];
const followTable      = backend.data.resources.tables['UserFollowedAuthor'];
const narratorFollowTable = backend.data.resources.tables['UserFollowedNarrator'];
const listenBufferTable = backend.data.resources.tables['StoryListenBuffer'];
const listenDedupeTable = backend.data.resources.tables['ListenDedupe'];
const eroticPinTable    = backend.data.resources.tables['EroticPin'];
const listenDayTable    = backend.data.resources.tables['StoryListenDay'];
const trendingTable     = backend.data.resources.tables['TrendingSnapshot'];
const tagInsightTable   = backend.data.resources.tables['TagInsight'];

// ── stream failure queue ──────────────────────────────────────────────────
// Stream records that still fail after their retries land here (kept 14 days) instead of being
// silently dropped, so aggregator drift can be seen and replayed.
const streamFailureStack = backend.createStack('StreamFailures');
const streamFailureQueue = new sqs.Queue(streamFailureStack, 'StreamFailureQueue', {
  retentionPeriod: Duration.days(14),
});
const onFailure = new SqsDlq(streamFailureQueue);

// ── upload-url ────────────────────────────────────────────────────────────
// Signs short-lived upload links for the CMS. The storage rules are read-only for app users, so this
// function (admin-only) is the only way to write story / author / narrator files.
const uploadUrlFn = backend.uploadUrl.resources.lambda as lambda.Function;
const storageBucket = backend.storage.resources.bucket;
uploadUrlFn.addEnvironment('STORAGE_BUCKET_NAME', storageBucket.bucketName);
['stories/*', 'authors/*', 'narrators/*'].forEach(prefix => storageBucket.grantPut(uploadUrlFn, prefix));

// ── audio-links / audio CDN ───────────────────────────────────────────────
// Story audio is served through CloudFront with signed links that last 7 days (the old bucket links die in
// about an hour). The bucket itself stays private: only this CDN can read it. Files are not moved. The
// public half of the signing key is committed (cloudfront-public-key.pem); the private half is an Amplify
// secret read only by the audio-links function.
const cdnStack = backend.storage.stack;
const audioPublicKey = new cloudfront.PublicKey(cdnStack, 'AudioPublicKey', {
  encodedKey: readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'cloudfront-public-key.pem'), 'utf8'),
});
const audioKeyGroup = new cloudfront.KeyGroup(cdnStack, 'AudioKeyGroup', { items: [audioPublicKey] });
const audioCdn = new cloudfront.Distribution(cdnStack, 'AudioCdn', {
  comment: 'Runts story audio',
  defaultBehavior: {
    origin: origins.S3BucketOrigin.withOriginAccessControl(storageBucket),
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
    cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
    trustedKeyGroups: [audioKeyGroup],
  },
});
const audioLinksFn = backend.audioLinks.resources.lambda as lambda.Function;
audioLinksFn.addEnvironment('AUDIO_CDN_DOMAIN', audioCdn.distributionDomainName);
audioLinksFn.addEnvironment('AUDIO_KEY_PAIR_ID', audioPublicKey.publicKeyId);
audioLinksFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
audioLinksFn.addEnvironment('TAG_TABLE_NAME', backend.data.resources.tables['Tag'].tableName);
backend.data.resources.tables['Tag'].grantReadData(audioLinksFn);
// Reading an index needs its own permission, which the table grant above does not include for these tables.
// Guests: the erotic-story index and the erotic half of the tag name index (see audio-links/handler.ts).
audioLinksFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [
    `${storyTable.tableArn}/index/byEroticAndPublishedAt`,
    `${backend.data.resources.tables['Tag'].tableArn}/index/byName`,
  ],
}));
storyTable.grantReadData(audioLinksFn);   // guests: look up the stories they ask about
const premiumAudioTable = backend.data.resources.tables['PremiumAudio'];
audioLinksFn.addEnvironment('PREMIUM_AUDIO_TABLE_NAME', premiumAudioTable.tableName);
premiumAudioTable.grantReadData(audioLinksFn);   // signed-in listeners: which requested audio is premium

// ── share-preview ─────────────────────────────────────────────────────────
// The public page behind a shared story link: title, author and cover as link-preview tags, plus "Open in Runts".
// The website forwards tinkermedia.net/runts/story/* to this address (published as custom.sharePreviewUrl). It reads
// only live, non-erotic stories (see share-preview/preview.ts) and signs a short-lived cover link with the audio CDN key.
const sharePreviewFn = backend.sharePreview.resources.lambda as lambda.Function;
sharePreviewFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
sharePreviewFn.addEnvironment('AUTHOR_TABLE_NAME', backend.data.resources.tables['Author'].tableName);
sharePreviewFn.addEnvironment('AUDIO_CDN_DOMAIN', audioCdn.distributionDomainName);
sharePreviewFn.addEnvironment('AUDIO_KEY_PAIR_ID', audioPublicKey.publicKeyId);
storyTable.grantReadData(sharePreviewFn);
backend.data.resources.tables['Author'].grantReadData(sharePreviewFn);
sharePreviewFn.addEnvironment('NARRATOR_TABLE_NAME', backend.data.resources.tables['Narrator'].tableName);
backend.data.resources.tables['Narrator'].grantReadData(sharePreviewFn);
const sharePreviewUrl = sharePreviewFn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
backend.addOutput({ custom: { sharePreviewUrl: sharePreviewUrl.url } });

// ── comment-write ─────────────────────────────────────────────────────────
// The only writer of comments (postComment / editComment). Reads stories and users, and reads and writes comments.
const commentWriteFn = backend.commentWrite.resources.lambda as lambda.Function;
commentWriteFn.addEnvironment('COMMENT_TABLE_NAME', commentTable.tableName);
commentWriteFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
commentWriteFn.addEnvironment('USER_TABLE_NAME', userTable.tableName);
commentWriteFn.addEnvironment('COMMENT_BAN_TABLE_NAME', backend.data.resources.tables['CommentBan'].tableName);
backend.data.resources.tables['CommentBan'].grantReadData(commentWriteFn);
commentTable.grantReadWriteData(commentWriteFn);
storyTable.grantReadData(commentWriteFn);
userTable.grantReadData(commentWriteFn);
// The posting-rate check queries the comment table's byUserAndCreatedAt index; table grants do not cover indexes.
commentWriteFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${commentTable.tableArn}/index/*`],
}));

// ── car-progress / car-pass ───────────────────────────────────────────────
// While a story plays from the car with the app closed, the player library posts progress to car-progress's web
// address. It cannot sign in, so it sends a 30-day "car pass" (issued by car-pass, progress only). The address is
// published in the app's backend outputs (custom.carProgressUrl) so every environment finds its own.
const carProgressFn = backend.carProgress.resources.lambda as lambda.Function;
const carInProgressTable = backend.data.resources.tables['UserInProgressStory'];
const carPinnedTable     = backend.data.resources.tables['UserPinnedStory'];
const carFinishedTable   = backend.data.resources.tables['UserFinishedStory'];
carProgressFn.addEnvironment('IN_PROGRESS_TABLE_NAME', carInProgressTable.tableName);
carProgressFn.addEnvironment('PINNED_TABLE_NAME', carPinnedTable.tableName);
carProgressFn.addEnvironment('FINISHED_TABLE_NAME', carFinishedTable.tableName);
carProgressFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
carProgressFn.addEnvironment('USER_TABLE_NAME', userTable.tableName);
// The car's listening goes into the listening record through the same code as the phone (specs section 87).
const carListenStateTable = backend.data.resources.tables['CarListenState'];
carProgressFn.addEnvironment('LISTEN_MONTH_TABLE_NAME', backend.data.resources.tables['ListenMonth'].tableName);
carProgressFn.addEnvironment('LISTEN_DAY_TABLE_NAME', backend.data.resources.tables['ListenDay'].tableName);
carProgressFn.addEnvironment('CAR_LISTEN_STATE_TABLE_NAME', carListenStateTable.tableName);
backend.data.resources.tables['ListenMonth'].grantReadWriteData(carProgressFn);
backend.data.resources.tables['ListenDay'].grantReadWriteData(carProgressFn);
carListenStateTable.grantReadWriteData(carProgressFn);
backend.data.resources.cfnResources.amplifyDynamoDbTables['CarListenState'].timeToLiveAttribute = { attributeName: 'expiresAt', enabled: true };
carInProgressTable.grantReadWriteData(carProgressFn);
carPinnedTable.grantReadWriteData(carProgressFn);
carFinishedTable.grantReadWriteData(carProgressFn);
storyTable.grantReadData(carProgressFn);
userTable.grantWriteData(carProgressFn);
// The lookups go through each table's byUserAndStory index; for these tables the grants above do not cover
// index access, so allow Query on the indexes explicitly.
carProgressFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [carInProgressTable, carPinnedTable, carFinishedTable].map(t => `${t.tableArn}/index/*`),
}));
const carProgressUrl = carProgressFn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
backend.addOutput({ custom: { carProgressUrl: carProgressUrl.url } });

// ── erotic-pin ────────────────────────────────────────────────────────────
const eroticPinFn = backend.eroticPin.resources.lambda as lambda.Function;
eroticPinFn.addEnvironment('EROTIC_PIN_TABLE_NAME', eroticPinTable.tableName);
eroticPinTable.grantReadWriteData(eroticPinFn);

// ── increment-listens ─────────────────────────────────────────────────────
const incrementListensFn = backend.incrementListens.resources.lambda as lambda.Function;
incrementListensFn.addEnvironment('LISTEN_BUFFER_TABLE_NAME', listenBufferTable.tableName);
incrementListensFn.addEnvironment('LISTEN_DEDUPE_TABLE_NAME', listenDedupeTable.tableName);
listenBufferTable.grantReadWriteData(incrementListensFn);
listenDedupeTable.grantReadWriteData(incrementListensFn);
// Dedupe rows expire on their own (TTL attribute `expiresAt`, epoch seconds).
backend.data.resources.cfnResources.amplifyDynamoDbTables['ListenDedupe'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
};

// ── listens-aggregator ────────────────────────────────────────────────────
const listensAggregatorFn = backend.listensAggregator.resources.lambda as lambda.Function;
listensAggregatorFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
storyTable.grantReadWriteData(listensAggregatorFn);
listensAggregatorFn.addEnvironment('DAY_TABLE_NAME', listenDayTable.tableName);
listenDayTable.grantReadWriteData(listensAggregatorFn);
listenBufferTable.grantStreamRead(listensAggregatorFn);
listensAggregatorFn.addEventSource(new DynamoEventSource(listenBufferTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 100,
  maxBatchingWindow: Duration.seconds(60),
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── trending-snapshot (hourly) ─────────────────────────────────────────────
const trendingSnapshotFn = backend.trendingSnapshot.resources.lambda as lambda.Function;
trendingSnapshotFn.addEnvironment('DAY_TABLE_NAME', listenDayTable.tableName);
trendingSnapshotFn.addEnvironment('SNAPSHOT_TABLE_NAME', trendingTable.tableName);
listenDayTable.grantReadWriteData(trendingSnapshotFn);
trendingTable.grantReadWriteData(trendingSnapshotFn);
trendingSnapshotFn.addEnvironment('TAG_INSIGHT_TABLE_NAME', tagInsightTable.tableName);
tagInsightTable.grantReadWriteData(trendingSnapshotFn);
// The CDK grant covers the table but not its indexes on Amplify-managed tables; the byDay query needs this.
trendingSnapshotFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${listenDayTable.tableArn}/index/*`, `${tagInsightTable.tableArn}/index/*`],
}));

// ── tag-insights (every 3 hours) ───────────────────────────────────────────
const tagInsightsFn = backend.tagInsights.resources.lambda as lambda.Function;
tagInsightsFn.addEnvironment('STORYTAG_TABLE_NAME', storyTagTable.tableName);
tagInsightsFn.addEnvironment('TAG_TABLE_NAME', tagTable.tableName);
tagInsightsFn.addEnvironment('TAG_INSIGHT_TABLE_NAME', tagInsightTable.tableName);
storyTagTable.grantReadData(tagInsightsFn);
tagTable.grantReadWriteData(tagInsightsFn);   // writes Tag.latestStoryAt (only when it changes)
tagInsightTable.grantReadWriteData(tagInsightsFn);
// Scanning the live-links index needs the index grant spelled out (see trending-snapshot above).
tagInsightsFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Scan'],
  resources: [`${storyTagTable.tableArn}/index/*`],
}));

// ── rating-aggregator ─────────────────────────────────────────────────────
const ratingAggregatorFn = backend.ratingAggregator.resources.lambda as lambda.Function;
ratingAggregatorFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
ratingAggregatorFn.addEnvironment('FAVE_TABLE_NAME', faveTable.tableName);
storyTable.grantReadWriteData(ratingAggregatorFn);
faveTable.grantReadWriteData(ratingAggregatorFn);
ratingTable.grantStreamRead(ratingAggregatorFn);
ratingAggregatorFn.addEventSource(new DynamoEventSource(ratingTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── reaction-aggregator ───────────────────────────────────────────────────
const reactionAggregatorFn = backend.reactionAggregator.resources.lambda as lambda.Function;
reactionAggregatorFn.addEnvironment('REACTION_COUNT_TABLE_NAME', reactionCountTable.tableName);
reactionCountTable.grantReadWriteData(reactionAggregatorFn);
reactionTable.grantStreamRead(reactionAggregatorFn);
reactionAggregatorFn.addEventSource(new DynamoEventSource(reactionTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── comment-counter ───────────────────────────────────────────────────────
const commentCounterFn = backend.commentCounter.resources.lambda as lambda.Function;
commentCounterFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
storyTable.grantReadWriteData(commentCounterFn);
commentTable.grantStreamRead(commentCounterFn);
commentCounterFn.addEventSource(new DynamoEventSource(commentTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── tag-count-aggregator ──────────────────────────────────────────────────
const tagCountAggregatorFn = backend.tagCountAggregator.resources.lambda as lambda.Function;
tagCountAggregatorFn.addEnvironment('TAG_TABLE_NAME', tagTable.tableName);
tagTable.grantReadWriteData(tagCountAggregatorFn);
storyTagTable.grantStreamRead(tagCountAggregatorFn);
tagCountAggregatorFn.addEventSource(new DynamoEventSource(storyTagTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── story-stats-aggregator ────────────────────────────────────────────────
const storyStatsAggregatorFn = backend.storyStatsAggregator.resources.lambda as lambda.Function;
storyStatsAggregatorFn.addEnvironment('STORY_STATS_TABLE_NAME', storyStatsTable.tableName);
storyStatsTable.grantReadWriteData(storyStatsAggregatorFn);
storyTable.grantStreamRead(storyStatsAggregatorFn);
storyStatsAggregatorFn.addEventSource(new DynamoEventSource(storyTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── follow-count-aggregator ───────────────────────────────────────────────
const followCountAggregatorFn = backend.followCountAggregator.resources.lambda as lambda.Function;
followCountAggregatorFn.addEnvironment('USER_TABLE_NAME', userTable.tableName);
userTable.grantReadWriteData(followCountAggregatorFn);
followTable.grantStreamRead(followCountAggregatorFn);
followCountAggregatorFn.addEventSource(new DynamoEventSource(followTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));
// Narrator follows count into User.followedNarratorCount through the same Lambda.
followCountAggregatorFn.addEnvironment('NARRATOR_FOLLOW_TABLE_NAME', narratorFollowTable.tableName);
narratorFollowTable.grantStreamRead(followCountAggregatorFn);
followCountAggregatorFn.addEventSource(new DynamoEventSource(narratorFollowTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── tag-index-sync ────────────────────────────────────────────────────────
const tagIndexSyncFn = backend.tagIndexSync.resources.lambda as lambda.Function;
tagIndexSyncFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
tagIndexSyncFn.addEnvironment('STORYTAG_TABLE_NAME', storyTagTable.tableName);
tagIndexSyncFn.addEnvironment('PREMIUM_AUDIO_TABLE_NAME', premiumAudioTable.tableName);
premiumAudioTable.grantWriteData(tagIndexSyncFn);
tagIndexSyncFn.addEnvironment('STORYNARRATOR_TABLE_NAME', storyNarratorTable.tableName);
storyNarratorTable.grantReadWriteData(tagIndexSyncFn);
storyTable.grantReadWriteData(tagIndexSyncFn);
storyTagTable.grantReadWriteData(tagIndexSyncFn);
storyTable.grantStreamRead(tagIndexSyncFn);
storyTagTable.grantStreamRead(tagIndexSyncFn);
storyNarratorTable.grantStreamRead(tagIndexSyncFn);
tagIndexSyncFn.addEventSource(new DynamoEventSource(storyTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));
tagIndexSyncFn.addEventSource(new DynamoEventSource(storyTagTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));
tagIndexSyncFn.addEventSource(new DynamoEventSource(storyNarratorTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

// ── index query permissions ───────────────────────────────────────────────
// grantReadWriteData on these table handles does not cover their GSIs, so Lambdas that Query an
// index need it granted explicitly.
tagIndexSyncFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${storyTagTable.tableArn}/index/*`, `${storyNarratorTable.tableArn}/index/*`],
}));
reactionAggregatorFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${reactionCountTable.tableArn}/index/*`],
}));

// ── delete-account ────────────────────────────────────────────────────────
// The signed-in user deletes their own account: the User row (which fires user-cleanup below), then the Cognito user.
const deleteAccountFn = backend.deleteAccount.resources.lambda as lambda.Function;
deleteAccountFn.addEnvironment('USER_TABLE_NAME', userTable.tableName);
deleteAccountFn.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
userTable.grantWriteData(deleteAccountFn);
deleteAccountFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['cognito-idp:AdminDeleteUser'],
  resources: [backend.auth.resources.userPool.userPoolArn],
}));

// ── claim-free-premium ────────────────────────────────────────────────────
// Records the claim (conditional write, once per person), reads the offer's end date, then grants Premium
// through RevenueCat's API (secret REVENUECAT_SECRET_KEY).
const claimPremiumFn = backend.claimFreePremium.resources.lambda as lambda.Function;
const premiumClaimTable = backend.data.resources.tables['PremiumClaim'];
const appSettingTable = backend.data.resources.tables['AppSetting'];
claimPremiumFn.addEnvironment('CLAIM_TABLE_NAME', premiumClaimTable.tableName);
claimPremiumFn.addEnvironment('SETTING_TABLE_NAME', appSettingTable.tableName);
premiumClaimTable.grantReadWriteData(claimPremiumFn);
appSettingTable.grantReadData(claimPremiumFn);

// ── free story ────────────────────────────────────────────────────────────
// Every story is Premium except each person's one free story (see functions/free-story). audio-links starts it
// (when they press play) and the free-story function reports, finishes and releases it. Both read the CMS settings
// 'freeStoryMode' and 'freeStoryIntervalDays'.
const freeStoryTable = backend.data.resources.tables['FreeStory'];
const freeStoryFn = backend.freeStory.resources.lambda as lambda.Function;
const settingTableForFree = backend.data.resources.tables['AppSetting'];
freeStoryFn.addEnvironment('FREE_STORY_TABLE_NAME', freeStoryTable.tableName);
freeStoryFn.addEnvironment('SETTING_TABLE_NAME', settingTableForFree.tableName);
freeStoryTable.grantReadWriteData(freeStoryFn);
settingTableForFree.grantReadData(freeStoryFn);
audioLinksFn.addEnvironment('FREE_STORY_TABLE_NAME', freeStoryTable.tableName);
audioLinksFn.addEnvironment('SETTING_TABLE_NAME', settingTableForFree.tableName);
freeStoryTable.grantReadWriteData(audioLinksFn);
settingTableForFree.grantReadData(audioLinksFn);

// ── listening record (Creator Pool) ───────────────────────────────────────
// The app reports listening through the reportListening mutation (functions/listen-report, specs 85.1). ListenMonth holds one
// row per person, story and month; ListenDay is the per-person daily budget and expires by itself (TTL attribute `expiresAt`).
const listenRecordMonthTable = backend.data.resources.tables['ListenMonth'];
const listenRecordDayTable = backend.data.resources.tables['ListenDay'];
const listenReportFn = backend.listenReport.resources.lambda as lambda.Function;
listenReportFn.addEnvironment('LISTEN_MONTH_TABLE_NAME', listenRecordMonthTable.tableName);
listenReportFn.addEnvironment('LISTEN_DAY_TABLE_NAME', listenRecordDayTable.tableName);
listenReportFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
listenRecordMonthTable.grantReadWriteData(listenReportFn);
listenRecordDayTable.grantReadWriteData(listenReportFn);
storyTable.grantReadData(listenReportFn);
backend.data.resources.cfnResources.amplifyDynamoDbTables['ListenDay'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
};
// Raw listener rows expire by themselves about 14 months after their month (see listen-report/core.ts monthExpiry).
backend.data.resources.cfnResources.amplifyDynamoDbTables['ListenMonth'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
};

// ── pool-aggregator: Creator Pool running totals (specs section 86) ───────
// Folds the ListenMonth stream into StoryPoolMonth, exactly once per batch (PoolApplied markers, which expire by TTL).
const poolMonthTable = backend.data.resources.tables['StoryPoolMonth'];
const poolAppliedTable = backend.data.resources.tables['PoolApplied'];
const poolAggregatorFn = backend.poolAggregator.resources.lambda as lambda.Function;
poolAggregatorFn.addEnvironment('POOL_MONTH_TABLE_NAME', poolMonthTable.tableName);
poolAggregatorFn.addEnvironment('POOL_APPLIED_TABLE_NAME', poolAppliedTable.tableName);
poolAggregatorFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
poolMonthTable.grantReadWriteData(poolAggregatorFn);
poolAppliedTable.grantReadWriteData(poolAggregatorFn);
storyTable.grantReadData(poolAggregatorFn);
listenRecordMonthTable.grantStreamRead(poolAggregatorFn);
poolAggregatorFn.addEventSource(new DynamoEventSource(listenRecordMonthTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 100,
  maxBatchingWindow: Duration.seconds(60),
  retryAttempts: 3,
  bisectBatchOnError: true,
  onFailure,
}));
// ── pool-activity: Creator Pool v2 ratings and comments (specs 102e) ─────
const poolActivityTable = backend.data.resources.tables['PoolActivityMonth'];
const poolActivityFn = backend.poolActivity.resources.lambda as lambda.Function;
const shareLogFn = backend.shareLog.resources.lambda as lambda.Function;
for (const fn of [poolActivityFn, poolAggregatorFn, shareLogFn]) {
  fn.addEnvironment('POOL_ACTIVITY_TABLE_NAME', poolActivityTable.tableName);
  fn.addEnvironment('POOL_MONTH_TABLE_NAME', poolMonthTable.tableName);
  fn.addEnvironment('LISTEN_MONTH_TABLE_NAME', listenRecordMonthTable.tableName);
  fn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
  poolActivityTable.grantReadWriteData(fn);
  poolMonthTable.grantReadWriteData(fn);
  listenRecordMonthTable.grantReadData(fn);
  storyTable.grantReadData(fn);
}
ratingTable.grantStreamRead(poolActivityFn);
poolActivityFn.addEventSource(new DynamoEventSource(ratingTable, { startingPosition: StartingPosition.LATEST, batchSize: 10, retryAttempts: 3, bisectBatchOnError: true, onFailure }));
commentTable.grantStreamRead(poolActivityFn);
poolActivityFn.addEventSource(new DynamoEventSource(commentTable, { startingPosition: StartingPosition.LATEST, batchSize: 10, retryAttempts: 3, bisectBatchOnError: true, onFailure }));

backend.data.resources.cfnResources.amplifyDynamoDbTables['PoolApplied'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
};

// ── creator-pool: the monthly draft and its approval (admins only, specs section 86) ──
const creatorPoolFn = backend.creatorPool.resources.lambda as lambda.Function;
const payeeTable = backend.data.resources.tables['CreatorPayee'];
const poolRunTable = backend.data.resources.tables['PoolRun'];
const poolLineTable = backend.data.resources.tables['PoolStoryLine'];
const poolStatementTable = backend.data.resources.tables['PoolStatement'];
const payoutTable = backend.data.resources.tables['Payout'];
creatorPoolFn.addEnvironment('STORY_POOL_MONTH_TABLE_NAME', poolMonthTable.tableName);
creatorPoolFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
creatorPoolFn.addEnvironment('LISTEN_MONTH_TABLE_NAME', listenRecordMonthTable.tableName);
creatorPoolFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
creatorPoolFn.addEnvironment('RUN_TABLE_NAME', poolRunTable.tableName);
creatorPoolFn.addEnvironment('LINE_TABLE_NAME', poolLineTable.tableName);
creatorPoolFn.addEnvironment('STATEMENT_TABLE_NAME', poolStatementTable.tableName);
creatorPoolFn.addEnvironment('PAYOUT_TABLE_NAME', payoutTable.tableName);
poolMonthTable.grantReadData(creatorPoolFn);
creatorPoolFn.addEnvironment('POOL_ACTIVITY_TABLE_NAME', poolActivityTable.tableName);
poolActivityTable.grantReadData(creatorPoolFn);     // the v2 audit recounts ratings, comments and shares (read only)
listenRecordMonthTable.grantReadData(creatorPoolFn);      // the audit scans the raw listening rows (read only)
storyTable.grantReadData(creatorPoolFn);
payeeTable.grantReadData(creatorPoolFn);
poolRunTable.grantReadWriteData(creatorPoolFn);
poolLineTable.grantReadWriteData(creatorPoolFn);
poolStatementTable.grantReadWriteData(creatorPoolFn);
payoutTable.grantReadData(creatorPoolFn);                 // payouts are recorded, voided and read, never deleted
creatorPoolFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem'], resources: [payoutTable.tableArn] }));
// The run reads and clears rows through the byMonth indexes. Granting a table does not cover its indexes, so say so explicitly.
creatorPoolFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [poolMonthTable.tableArn, poolLineTable.tableArn, poolStatementTable.tableArn].map(arn => `${arn}/index/*`),
}));

// ── creator portal (specs section 88) ──
// The "creator" group: people who may open the creator portal. Created here so every environment has it. (The "admin" group is
// managed separately.) A creator can call only the creatorPortal query; the function reads only their own payee's rows.
new cognito.CfnUserPoolGroup(backend.auth.stack, 'CreatorGroup', {
  userPoolId: backend.auth.resources.userPool.userPoolId,
  groupName: 'creator',
  description: 'Creators who can open the creator portal and see their own earnings',
});

// Every email Cognito sends (sign-up and reset codes, creator invitations) comes from "Runts <noreply@runts.app>" through Amazon SES.
// The runts.app DOMAIN is verified in SES in us-east-2 (DKIM records in Route 53) and the account has production sending access.
// Amplify's `senders.email` setting looks for an SES identity named exactly like the address, so the domain identity is set here directly.
backend.auth.resources.cfnResources.cfnUserPool.emailConfiguration = {
  emailSendingAccount: 'DEVELOPER',
  from: 'Runts <noreply@runts.app>',
  sourceArn: backend.auth.stack.formatArn({ service: 'ses', resource: 'identity', resourceName: 'runts.app', region: 'us-east-2' }),
};
const creatorLoginTable = backend.data.resources.tables['CreatorLogin'];
const payeeStoryTable = backend.data.resources.tables['PayeeStory'];

// creator-admin: invite a creator (a Cognito login linked to a payee) and set who is paid for a story. Admins only.
const creatorAdminFn = backend.creatorAdmin.resources.lambda as lambda.Function;
creatorAdminFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
creatorAdminFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
creatorAdminFn.addEnvironment('PAYEE_STORY_TABLE_NAME', payeeStoryTable.tableName);
creatorAdminFn.addEnvironment('CREATOR_LOGIN_TABLE_NAME', creatorLoginTable.tableName);
creatorAdminFn.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
// Submissions review (specs section 93): read a submission and its files, move it through review, link it to its Story.
creatorAdminFn.addEnvironment('SUBMISSION_TABLE_NAME', backend.data.resources.tables['Submission'].tableName);
creatorAdminFn.addEnvironment('SUBMISSION_EVENT_TABLE_NAME', backend.data.resources.tables['SubmissionEvent'].tableName);
creatorAdminFn.addEnvironment('STORAGE_BUCKET_NAME', backend.storage.resources.bucket.bucketName);
backend.data.resources.tables['Submission'].grantReadWriteData(creatorAdminFn);
backend.data.resources.tables['SubmissionEvent'].grantReadWriteData(creatorAdminFn);
creatorAdminFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: ['Submission', 'SubmissionEvent'].map(n => `${backend.data.resources.tables[n].tableArn}/index/*`) }));
backend.storage.resources.bucket.grantRead(creatorAdminFn, 'submissions/*');
// Signed documents for payees (specs section 102t): private prefix, reached only through this function.
const payeeDocumentTable = backend.data.resources.tables['PayeeDocument'];
creatorAdminFn.addEnvironment('DOCUMENT_TABLE_NAME', payeeDocumentTable.tableName);
payeeDocumentTable.grantReadWriteData(creatorAdminFn);
creatorAdminFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: [`${payeeDocumentTable.tableArn}/index/*`] }));
backend.storage.resources.bucket.grantRead(creatorAdminFn, 'creator-agreements/*');
backend.storage.resources.bucket.grantPut(creatorAdminFn, 'creator-agreements/*');
payeeTable.grantReadWriteData(creatorAdminFn);
payeeStoryTable.grantReadWriteData(creatorAdminFn);
creatorLoginTable.grantReadWriteData(creatorAdminFn);
// Only the two story fields it needs, not the whole table.
creatorAdminFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'], resources: [storyTable.tableArn] }));
// Table grants do not cover indexes: the login lookup by payee goes through the byPayee index.
creatorAdminFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: [`${creatorLoginTable.tableArn}/index/*`] }));
creatorAdminFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminAddUserToGroup', 'cognito-idp:ListUsers'],
  resources: [backend.auth.resources.userPool.userPoolArn],
}));

// creator-portal: a creator's own earnings (read only).
const creatorPortalFn = backend.creatorPortal.resources.lambda as lambda.Function;
creatorPortalFn.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
creatorPortalFn.addEnvironment('CREATOR_LOGIN_TABLE_NAME', creatorLoginTable.tableName);
creatorPortalFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
creatorPortalFn.addEnvironment('PAYEE_STORY_TABLE_NAME', payeeStoryTable.tableName);
creatorPortalFn.addEnvironment('RUN_TABLE_NAME', poolRunTable.tableName);
creatorPortalFn.addEnvironment('STATEMENT_TABLE_NAME', poolStatementTable.tableName);
creatorPortalFn.addEnvironment('PAYOUT_TABLE_NAME', payoutTable.tableName);
creatorPortalFn.addEnvironment('LINE_TABLE_NAME', poolLineTable.tableName);
creatorPortalFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
creatorPortalFn.addEnvironment('STORY_POOL_MONTH_TABLE_NAME', poolMonthTable.tableName);
for (const tbl of [creatorLoginTable, payeeTable, payeeStoryTable, poolRunTable, poolStatementTable, poolLineTable, storyTable, poolMonthTable, payoutTable]) tbl.grantReadData(creatorPortalFn);
creatorPortalFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [payeeStoryTable, poolStatementTable, payoutTable].map(tbl => `${tbl.tableArn}/index/*`),
}));

// creator-submissions: a creator's own story drafts (specs section 93). Reads and writes only the two Submission tables; files only under submissions/.
const submissionTable = backend.data.resources.tables['Submission'];
const submissionEventTable = backend.data.resources.tables['SubmissionEvent'];
const creatorSubmissionsFn = backend.creatorSubmissions.resources.lambda as lambda.Function;
creatorSubmissionsFn.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
creatorSubmissionsFn.addEnvironment('SUBMISSION_TABLE_NAME', submissionTable.tableName);
creatorSubmissionsFn.addEnvironment('SUBMISSION_EVENT_TABLE_NAME', submissionEventTable.tableName);
creatorSubmissionsFn.addEnvironment('CREATOR_LOGIN_TABLE_NAME', creatorLoginTable.tableName);
creatorSubmissionsFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
creatorSubmissionsFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
creatorSubmissionsFn.addEnvironment('STORAGE_BUCKET_NAME', backend.storage.resources.bucket.bucketName);
submissionTable.grantReadWriteData(creatorSubmissionsFn);          // Get/Put/Update/Delete/Query on the table
submissionEventTable.grantReadWriteData(creatorSubmissionsFn);
creatorLoginTable.grantReadData(creatorSubmissionsFn);
creatorSubmissionsFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [payeeTable.tableArn] }));
creatorSubmissionsFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:BatchGetItem'], resources: [storyTable.tableArn] }));
// Table grants do not cover indexes: the lists go through byPayee and bySubmission.
creatorSubmissionsFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: [submissionTable, submissionEventTable].map(tbl => `${tbl.tableArn}/index/*`) }));
backend.storage.resources.bucket.grantPut(creatorSubmissionsFn, 'submissions/*');
backend.storage.resources.bucket.grantRead(creatorSubmissionsFn, 'submissions/*');
backend.storage.resources.bucket.grantDelete(creatorSubmissionsFn, 'submissions/*');

// Creator and admin functions check that two-step sign-in is on (functions/shared/mfa.ts): read the user's own settings, nothing else.
creatorPoolFn.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);   // the admin functions ask for it too
for (const fn of [creatorPortalFn, creatorSubmissionsFn, creatorAdminFn, creatorPoolFn]) {
  fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser'], resources: [backend.auth.resources.userPool.userPoolArn] }));
}

// ── user-cleanup ──────────────────────────────────────────────────────────
// Account deletion only removes the User row from the app; this Lambda (fired by that row's REMOVE
// stream record) deletes everything the user owned, reading each table through its userId index.
const userCleanupFn = backend.userCleanup.resources.lambda as lambda.Function;
const cleanupTargets: { model: string; index: string }[] = [
  { model: 'UserPinnedStory',     index: 'byUserAndStory' },
  { model: 'UserFinishedStory',   index: 'byUserAndStory' },
  { model: 'UserInProgressStory', index: 'byUserAndStory' },
  { model: 'UserRating',          index: 'byUserAndStory' },
  { model: 'UserReaction',        index: 'byUserAndStory' },
  { model: 'UserFavoritedStory',  index: 'byUserAndStory' },
  { model: 'UserFollowedAuthor',  index: 'byUserAndAuthor' },
  { model: 'UserFollowedNarrator', index: 'byUserAndNarrator' },
  { model: 'UserFollowedTag',     index: 'byUserAndTag' },
  { model: 'UserBookmark',        index: 'byUserAndCreatedAt' },
  { model: 'UserDevice',          index: 'byUserId' },
  { model: 'Comment',             index: 'byUserAndCreatedAt' },
  { model: 'UserBlock',           index: 'byUserAndBlocked' },
  { model: 'ListenMonth',         index: 'byUserId' },
  { model: 'CarListenState',      index: 'byUserId' },
  { model: 'CommentReport',       index: 'byUserAndComment' },
  { model: 'PoolActivityMonth',   index: 'byUserId' },
];
userCleanupFn.addEnvironment('CLEANUP_TARGETS', Stack.of(userCleanupFn).toJsonString(
  cleanupTargets.map(t => ({ table: backend.data.resources.tables[t.model].tableName, index: t.index })),
));
userCleanupFn.addEnvironment('EROTIC_PIN_TABLE_NAME', eroticPinTable.tableName);
eroticPinTable.grantWriteData(userCleanupFn);
userCleanupFn.addEnvironment('PREMIUM_CLAIM_TABLE_NAME', premiumClaimTable.tableName);
userCleanupFn.addEnvironment('FREE_STORY_TABLE_NAME', freeStoryTable.tableName);
freeStoryTable.grantWriteData(userCleanupFn);
premiumClaimTable.grantWriteData(userCleanupFn);
userCleanupFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query', 'dynamodb:BatchWriteItem', 'dynamodb:DeleteItem'],
  resources: cleanupTargets.flatMap(t => {
    const arn = backend.data.resources.tables[t.model].tableArn;
    return [arn, `${arn}/index/*`];
  }),
}));
// The uploaded profile photo is deleted with the account: this function may delete files under profile-pictures/ only.
userCleanupFn.addEnvironment('STORAGE_BUCKET_NAME', storageBucket.bucketName);
storageBucket.grantDelete(userCleanupFn, 'profile-pictures/*');
userTable.grantStreamRead(userCleanupFn);
userCleanupFn.addEventSource(new DynamoEventSource(userTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 1,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
  filters: [lambda.FilterCriteria.filter({ eventName: lambda.FilterRule.isEqual('REMOVE') })],
}));


// ── backups (production only) ─────────────────────────────────────────────
// Point-in-time recovery on every table (restore to any second in the last 35 days) and versioning on the
// storage bucket (an overwritten or deleted file can be brought back; old versions expire after 30 days
// so cost stays bounded). Sandboxes and staging skip this to avoid the extra cost.
if (process.env.AWS_BRANCH === 'production') {
  Object.values(backend.data.resources.cfnResources.amplifyDynamoDbTables).forEach(table => {
    table.pointInTimeRecoveryEnabled = true;
  });
  const cfnBucket = backend.storage.resources.cfnResources.cfnBucket;
  cfnBucket.versioningConfiguration = { status: 'Enabled' };
  cfnBucket.lifecycleConfiguration = {
    rules: [{
      id: 'expire-old-versions',
      status: 'Enabled',
      noncurrentVersionExpiration: { noncurrentDays: 30 },
    }],
  };
}


// ── monitoring ────────────────────────────────────────────────────────────
// One alerts topic per environment. Nothing is subscribed in code (so no address lives in the repo):
// subscribe once per environment with `aws sns subscribe` (see handoff, "Monitoring").
// The topic sits in its own stack so data-health (in the data stack) can publish to it while the alarms
// stack, which watches every function, depends on both without a circular reference.
const alertsStack = backend.createStack('AlertsTopic');
const alertsTopic = new sns.Topic(alertsStack, 'AlertsTopic', { displayName: 'Runts alerts' });

const dataHealthFn = backend.dataHealth.resources.lambda as lambda.Function;
dataHealthFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
dataHealthFn.addEnvironment('STORYTAG_TABLE_NAME', storyTagTable.tableName);
dataHealthFn.addEnvironment('TRENDING_TABLE_NAME', trendingTable.tableName);
dataHealthFn.addEnvironment('ALERT_TOPIC_ARN', alertsTopic.topicArn);
storyTable.grantReadWriteData(dataHealthFn);
storyTagTable.grantReadWriteData(dataHealthFn);
trendingTable.grantReadData(dataHealthFn);
alertsTopic.grantPublish(dataHealthFn);

// ── comment reports: intake and reminders (specs section 99) ──
// Moderators get an email for each valid report and a reminder while one stays open. Like the alerts topic, nothing is
// subscribed in code: subscribe once per environment (production only) with `aws sns subscribe`.
const moderationTopic = new sns.Topic(alertsStack, 'ModerationTopic', { displayName: 'Runts moderation' });
const commentReportTable = backend.data.resources.tables['CommentReport'];
const commentFlagTable = backend.data.resources.tables['CommentFlag'];

const reportIntakeFn = backend.reportIntake.resources.lambda as lambda.Function;
reportIntakeFn.addEnvironment('COMMENT_REPORT_TABLE_NAME', commentReportTable.tableName);
reportIntakeFn.addEnvironment('COMMENT_TABLE_NAME', commentTable.tableName);
reportIntakeFn.addEnvironment('COMMENT_FLAG_TABLE_NAME', commentFlagTable.tableName);
commentFlagTable.grantReadWriteData(reportIntakeFn);
reportIntakeFn.addEnvironment('MODERATION_TOPIC_ARN', moderationTopic.topicArn);
commentReportTable.grantReadWriteData(reportIntakeFn);
commentTable.grantReadWriteData(reportIntakeFn);   // hides a heavily reported comment
moderationTopic.grantPublish(reportIntakeFn);
reportIntakeFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${commentReportTable.tableArn}/index/*`],
}));
commentReportTable.grantStreamRead(reportIntakeFn);
reportIntakeFn.addEventSource(new DynamoEventSource(commentReportTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
}));

const reportReminderFn = backend.reportReminder.resources.lambda as lambda.Function;
reportReminderFn.addEnvironment('COMMENT_FLAG_TABLE_NAME', commentFlagTable.tableName);
reportReminderFn.addEnvironment('MODERATION_TOPIC_ARN', moderationTopic.topicArn);
moderationTopic.grantPublish(reportReminderFn);
reportReminderFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:Query'],
  resources: [`${commentFlagTable.tableArn}/index/*`],
}));

// Scheduled publishing: every 5 minutes puts due ScheduledRelease stories live (specs section 102d).
const releaseTable = backend.data.resources.tables['ScheduledRelease'];
const releasePublisherFn = backend.releasePublisher.resources.lambda as lambda.Function;
releasePublisherFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
releasePublisherFn.addEnvironment('RELEASE_TABLE_NAME', releaseTable.tableName);
releasePublisherFn.addEnvironment('ALERT_TOPIC_ARN', alertsTopic.topicArn);
storyTable.grantReadData(releasePublisherFn);
releaseTable.grantReadData(releasePublisherFn);
releasePublisherFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:UpdateItem'], resources: [storyTable.tableArn, releaseTable.tableArn] }));
releasePublisherFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: [`${releaseTable.tableArn}/index/*`] }));   // grantReadData does not cover the table's indexes
alertsTopic.grantPublish(releasePublisherFn);

// Go-live email: when a story that has a payee goes live, the payee gets one email from Runts <noreply@runts.app> (specs section 102k).
// Only production sends; dev and staging log what they would send (set GOLIVE_EMAIL_MODE=send, and GOLIVE_EMAIL_REDIRECT_TO to test safely).
const goliveEmailFn = backend.goliveEmail.resources.lambda as lambda.Function;
goliveEmailFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
goliveEmailFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
goliveEmailFn.addEnvironment('GOLIVE_EMAIL_MODE', process.env.AWS_BRANCH === 'production' ? 'send' : 'log');
payeeTable.grantReadData(goliveEmailFn);
storyTable.grantStreamRead(goliveEmailFn);
goliveEmailFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:UpdateItem'], resources: [storyTable.tableArn] }));   // the once-only mark (goLiveEmailAt)
goliveEmailFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['ses:SendEmail'],
  resources: [goliveEmailFn.stack.formatArn({ service: 'ses', resource: 'identity', resourceName: 'runts.app', region: 'us-east-2' })],
}));
goliveEmailFn.addEventSource(new DynamoEventSource(storyTable, {
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
  bisectBatchOnError: true,
  onFailure,
  filters: [lambda.FilterCriteria.filter({
    eventName: lambda.FilterRule.or('INSERT', 'MODIFY'),
    dynamodb: { NewImage: { live: { S: lambda.FilterRule.isEqual('true') } } },
  })],
}));

// Author emails (specs section 102s): submission updates, go-live date notice, statement ready, payment sent, and a daily reminder for missing
// tax, payout or license. Production sends; dev and staging only log. Each email is claimed once in AuthorEmailLog so retries never send twice.
const authorEmailFn = backend.authorEmail.resources.lambda as lambda.Function;
const authorEmailLogTable = backend.data.resources.tables['AuthorEmailLog'];
authorEmailFn.addEnvironment('PAYEE_TABLE_NAME', payeeTable.tableName);
authorEmailFn.addEnvironment('SUBMISSION_TABLE_NAME', submissionTable.tableName);
authorEmailFn.addEnvironment('SUBMISSION_EVENT_TABLE_NAME', submissionEventTable.tableName);
authorEmailFn.addEnvironment('STORY_TABLE_NAME', storyTable.tableName);
authorEmailFn.addEnvironment('RELEASE_TABLE_NAME', releaseTable.tableName);
authorEmailFn.addEnvironment('RUN_TABLE_NAME', poolRunTable.tableName);
authorEmailFn.addEnvironment('STATEMENT_TABLE_NAME', poolStatementTable.tableName);
authorEmailFn.addEnvironment('PAYOUT_TABLE_NAME', payoutTable.tableName);
authorEmailFn.addEnvironment('EMAIL_LOG_TABLE_NAME', authorEmailLogTable.tableName);
authorEmailFn.addEnvironment('AUTHOR_EMAIL_MODE', process.env.AWS_BRANCH === 'production' ? 'send' : 'log');
[payeeTable, submissionTable, storyTable, authorEmailLogTable].forEach(t => t.grantReadData(authorEmailFn));
authorEmailFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], resources: [authorEmailLogTable.tableArn] }));
authorEmailFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Query'], resources: [`${poolStatementTable.tableArn}/index/*`] }));
authorEmailFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:Scan'], resources: [submissionTable.tableArn] }));
authorEmailFn.addToRolePolicy(new iam.PolicyStatement({
  actions: ['ses:SendEmail'],
  resources: [authorEmailFn.stack.formatArn({ service: 'ses', resource: 'identity', resourceName: 'runts.app', region: 'us-east-2' })],
}));
for (const [table, events] of [
  [submissionEventTable, ['INSERT']], [releaseTable, ['INSERT', 'MODIFY']], [poolRunTable, ['MODIFY']], [payoutTable, ['INSERT']],
] as const) {
  table.grantStreamRead(authorEmailFn);
  authorEmailFn.addEventSource(new DynamoEventSource(table, {
    startingPosition: StartingPosition.LATEST,
    batchSize: 10,
    retryAttempts: 2,
    bisectBatchOnError: true,
    onFailure,
    filters: [lambda.FilterCriteria.filter({ eventName: lambda.FilterRule.or(...events) })],
  }));
}

// Alarms exist only in production. Each alarm costs a small monthly fee, and dev and staging have no users to protect,
// so creating them there only added to the bill (a few dollars a month in total).
if (process.env.AWS_BRANCH === 'production') {
  const alarmsStack = backend.createStack('Alarms');
  const alarmAction = new SnsAction(alertsTopic);
  const watch = (alarm: cloudwatch.Alarm) => { alarm.addAlarmAction(alarmAction); return alarm; };

  // Any error in any function.
  const allFunctions: Record<string, lambda.Function> = {
    incrementListens: backend.incrementListens.resources.lambda as lambda.Function,
    ratingAggregator: backend.ratingAggregator.resources.lambda as lambda.Function,
    reactionAggregator: backend.reactionAggregator.resources.lambda as lambda.Function,
    commentCounter: backend.commentCounter.resources.lambda as lambda.Function,
    reportIntake: reportIntakeFn,
    reportReminder: reportReminderFn,
    tagCountAggregator: backend.tagCountAggregator.resources.lambda as lambda.Function,
    storyStatsAggregator: backend.storyStatsAggregator.resources.lambda as lambda.Function,
    followCountAggregator: backend.followCountAggregator.resources.lambda as lambda.Function,
    tagIndexSync: backend.tagIndexSync.resources.lambda as lambda.Function,
    listensAggregator: backend.listensAggregator.resources.lambda as lambda.Function,
    listenReport: listenReportFn,
    poolAggregator: poolAggregatorFn,
    goliveEmail: goliveEmailFn,
    authorEmail: authorEmailFn,
    poolActivity: poolActivityFn,
    shareLog: shareLogFn,
    creatorPool: creatorPoolFn,
    creatorAdmin: creatorAdminFn,
    creatorPortal: creatorPortalFn,
    creatorSubmissions: creatorSubmissionsFn,
    userCleanup: backend.userCleanup.resources.lambda as lambda.Function,
    eroticPin: backend.eroticPin.resources.lambda as lambda.Function,
    uploadUrl: backend.uploadUrl.resources.lambda as lambda.Function,
    trendingSnapshot: backend.trendingSnapshot.resources.lambda as lambda.Function,
    tagInsights: backend.tagInsights.resources.lambda as lambda.Function,
    dataHealth: dataHealthFn,
    deleteAccount: backend.deleteAccount.resources.lambda as lambda.Function,
    claimFreePremium: claimPremiumFn,
    freeStory: freeStoryFn,
    releasePublisher: releasePublisherFn,
  };
  for (const [name, fn] of Object.entries(allFunctions)) {
    watch(new cloudwatch.Alarm(alarmsStack, `${name}Errors`, {
      alarmDescription: `${name} threw errors`,
      metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }));
  }

  // Scheduled jobs that stop running (a silent failure no error alarm would catch).
  const scheduled: Array<[string, lambda.Function, Duration, number]> = [
    ['trendingSnapshot', allFunctions.trendingSnapshot, Duration.hours(3), 1],   // runs hourly
    ['tagInsights', allFunctions.tagInsights, Duration.hours(6), 1],             // runs every 3h
    ['dataHealth', allFunctions.dataHealth, Duration.days(1), 2],                // runs daily
    ['reportReminder', allFunctions.reportReminder, Duration.hours(12), 1],      // runs every 6h
    ['releasePublisher', allFunctions.releasePublisher, Duration.minutes(30), 1], // runs every 5 minutes
  ];
  for (const [name, fn, period, periods] of scheduled) {
    watch(new cloudwatch.Alarm(alarmsStack, `${name}Missed`, {
      alarmDescription: `${name} has not run on schedule`,
      metric: fn.metricInvocations({ period, statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: periods,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    }));
  }

  // Stream records that exhausted their retries.
  watch(new cloudwatch.Alarm(alarmsStack, 'StreamFailureQueueNotEmpty', {
    alarmDescription: 'Stream records landed in the failure queue (aggregators may be drifting)',
    metric: streamFailureQueue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
    threshold: 1,
    evaluationPeriods: 1,
    comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
  }));

  // DynamoDB throttling on the tables every screen depends on.
  const throttleTables: Record<string, { tableName: string }> = {
    Story: storyTable, StoryTag: storyTagTable, StoryListenDay: listenDayTable, TagInsight: tagInsightTable, TrendingSnapshot: trendingTable,
  };
  for (const [name, table] of Object.entries(throttleTables)) {
    for (const kind of ['ReadThrottleEvents', 'WriteThrottleEvents']) {
      watch(new cloudwatch.Alarm(alarmsStack, `${name}${kind}`, {
        alarmDescription: `${name} is being throttled (${kind})`,
        metric: new cloudwatch.Metric({
          namespace: 'AWS/DynamoDB', metricName: kind, dimensionsMap: { TableName: table.tableName },
          statistic: 'Sum', period: Duration.minutes(5),
        }),
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }));
    }
  }

  // The API itself failing.
  watch(new cloudwatch.Alarm(alarmsStack, 'AppSyncServerErrors', {
    alarmDescription: 'AppSync is returning server errors',
    metric: new cloudwatch.Metric({
      namespace: 'AWS/AppSync', metricName: '5XXError', dimensionsMap: { GraphQLAPIId: backend.data.resources.graphqlApi.apiId },
      statistic: 'Sum', period: Duration.minutes(5),
    }),
    threshold: 5,
    evaluationPeriods: 1,
    comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
  }));
}

// ── Sign in with Apple: token table ───────────────────────────────────────
// One row per user holding Apple's refresh token (so it can be revoked on account deletion), plus short-lived
// "nonce used" rows that stop a sign-in being replayed. Deliberately NOT in the data schema: the app can never
// read it, only the sign-in and delete functions. Own stack so it never depends on auth or data (no cycles).
const appleStack = backend.createStack('AppleSignIn');
const isProduction = process.env.AWS_BRANCH === 'production';
const appleTable = new dynamodb.Table(appleStack, 'AppleTokens', {
  partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  timeToLiveAttribute: 'ttl',
  pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProduction },
  removalPolicy: isProduction ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
});
backend.appleVerifyChallenge.addEnvironment('APPLE_TABLE_NAME', appleTable.tableName);
appleTable.grantReadWriteData(backend.appleVerifyChallenge.resources.lambda);
// The sign-up check looks users up by email and links a Google sign-in to an existing account. It can only name the
// pool by wildcard here (the pool depends on this function), so it is limited to these two calls in this account.
const preSignUpStack = Stack.of(backend.applePreSignUp.resources.lambda);
backend.applePreSignUp.resources.lambda.addToRolePolicy(new iam.PolicyStatement({
  actions: ['cognito-idp:ListUsers', 'cognito-idp:AdminLinkProviderForUser', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword'],
  resources: [`arn:aws:cognito-idp:${preSignUpStack.region}:${preSignUpStack.account}:userpool/*`],
}));
// Account deletion reads the stored Apple token and revokes it.
backend.deleteAccount.addEnvironment('APPLE_TABLE_NAME', appleTable.tableName);
appleTable.grantReadWriteData(backend.deleteAccount.resources.lambda);

// ── API rate limit (AWS WAF in front of the data API) ─────────────────────────
// Guests browse without an account, so the API accepts anonymous (IAM-signed) requests. A rate limit per IP address
// keeps one visitor from hammering it. Two rules, each counted over 5 minutes per IP address:
//   GuestRateLimit   - requests signed the way guests sign them (AWS4-HMAC-SHA256); signed-in users send a login
//                      token instead, so this rule never touches them.
//   GeneralRateLimit - everything, a looser backstop.
// A normal screen makes a few dozen calls, so these limits are far above real use; many people behind one shared
// address (an office, a mobile carrier) still fit. Blocked callers get a 403 until their rate drops.
// Counting metrics appear in CloudWatch as runts-api-guest-rate and runts-api-general-rate.
// The firewall exists only in production: it costs a monthly fee per environment, and dev and staging have no public users.
if (process.env.AWS_BRANCH === 'production') {
  const firewallStack = backend.createStack('ApiFirewall');
  const rateRule = (name: string, priority: number, limit: number, guestsOnly: boolean): wafv2.CfnWebACL.RuleProperty => ({
    name,
    priority,
    action: { block: {} },
    statement: {
      rateBasedStatement: {
        limit,
        aggregateKeyType: 'IP',
        evaluationWindowSec: 300,
        ...(guestsOnly ? {
          scopeDownStatement: {
            byteMatchStatement: {
              searchString: 'AWS4-HMAC-SHA256',
              fieldToMatch: { singleHeader: { name: 'authorization' } },
              textTransformations: [{ priority: 0, type: 'NONE' }],
              positionalConstraint: 'STARTS_WITH',
            },
          },
        } : {}),
      },
    },
    visibilityConfig: { cloudWatchMetricsEnabled: true, sampledRequestsEnabled: true, metricName: guestsOnly ? 'runts-api-guest-rate' : 'runts-api-general-rate' },
  });
  const apiWebAcl = new wafv2.CfnWebACL(firewallStack, 'ApiWebAcl', {
    scope: 'REGIONAL',
    defaultAction: { allow: {} },
    visibilityConfig: { cloudWatchMetricsEnabled: true, sampledRequestsEnabled: true, metricName: 'runts-api-acl' },
    rules: [rateRule('GuestRateLimit', 0, 1500, true), rateRule('GeneralRateLimit', 1, 6000, false)],
  });
  new wafv2.CfnWebACLAssociation(firewallStack, 'ApiWebAclAssociation', {
    resourceArn: backend.data.resources.cfnResources.cfnGraphqlApi.attrArn,
    webAclArn: apiWebAcl.attrArn,
  });
}
