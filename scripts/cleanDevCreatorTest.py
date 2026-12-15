#!/usr/bin/env python3
"""
Dev sandbox ONLY: removes the Creator Pool test data made while building the pool, the portal and payouts.

  python3 scripts/cleanDevCreatorTest.py            dry run: counts only, nothing changes
  python3 scripts/cleanDevCreatorTest.py --apply    does it

What it clears (dev only, the suffix below is the dev tables; staging and production are not reachable from here):
  - whole tables: CreatorPayee, PayeeStory, CreatorLogin, PoolRun, PoolStoryLine, PoolStatement, Payout,
    StoryPoolMonth, PoolApplied  (all test data in dev; the monthly totals are rebuilt by new listening)
  - the pool marks on stories (poolPayeeId, poolAudioBy are removed; the stories themselves stay)
  - the test listening of user car-test-ann (ListenMonth, ListenDay, CarListenState rows)
  - Cognito test users whose email starts with admin+creator (the invited test creators)
  - the 'creator' group membership of admin@tinkermedia.net (the account stays)
"""
import json, os, subprocess, sys, tempfile, time
REGION = os.environ.get('AWS_REGION', 'us-east-2')
DEV = 'ksza7azahbfobkmlxyzaoqnhf4-NONE'
APPLY = '--apply' in sys.argv
WHOLE = ['CreatorPayee', 'PayeeStory', 'CreatorLogin', 'PoolRun', 'PoolStoryLine', 'PoolStatement', 'Payout', 'StoryPoolMonth', 'PoolApplied']
TEST_USER = 'car-test-ann'
OWNER_EMAIL = 'admin@tinkermedia.net'

def aws(*a, ok=False):
    r = subprocess.run(['aws', '--region', REGION, *a], capture_output=True, text=True)
    if r.returncode != 0:
        if ok: return None
        print('AWS ERROR:', r.stderr.strip()); sys.exit(1)
    return r.stdout

def scan(table, proj, filt=None, names=None, values=None):
    start = None
    while True:
        a = ['dynamodb', 'scan', '--table-name', table, '--projection-expression', proj, '--max-items', '500', '--output', 'json']
        if filt: a += ['--filter-expression', filt]
        if names: a += ['--expression-attribute-names', json.dumps(names)]
        if values: a += ['--expression-attribute-values', json.dumps(values)]
        if start: a += ['--starting-token', start]
        out = json.loads(aws(*a))
        yield from out.get('Items', [])
        start = out.get('NextToken')
        if not start: break

def delete_keys(table, keys):
    for k in range(0, len(keys), 25):
        req = {table: [{'DeleteRequest': {'Key': {'id': {'S': x}}}} for x in keys[k:k + 25]]}
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf: json.dump(req, tf)
        aws('dynamodb', 'batch-write-item', '--request-items', 'file://' + tf.name)
        os.unlink(tf.name); time.sleep(0.1)

for m in WHOLE:
    t = f'{m}-{DEV}'
    ids = [i['id']['S'] for i in scan(t, 'id')]
    print('%-16s rows: %d' % (m, len(ids)))
    if APPLY and ids: delete_keys(t, ids); print('   deleted')

st = f'Story-{DEV}'
marked = [i['id']['S'] for i in scan(st, 'id', 'attribute_exists(poolPayeeId) OR attribute_exists(poolAudioBy)')]
print('%-16s stories with pool marks: %d' % ('Story', len(marked)))
if APPLY:
    for sid in marked:
        aws('dynamodb', 'update-item', '--table-name', st, '--key', json.dumps({'id': {'S': sid}}), '--update-expression', 'REMOVE poolPayeeId, poolAudioBy')
    if marked: print('   marks removed')

for m in ['ListenMonth', 'ListenDay', 'CarListenState']:
    t = f'{m}-{DEV}'
    ids = [i['id']['S'] for i in scan(t, 'id', 'begins_with(id, :u)', None, {':u': {'S': TEST_USER + '#'}})]   # ids start with userId#
    print('%-16s rows of %s: %d' % (m, TEST_USER, len(ids)))
    if APPLY and ids: delete_keys(t, ids); print('   deleted')

pool = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'amplify_outputs.dev.json')))['auth']['user_pool_id']
users = json.loads(aws('cognito-idp', 'list-users', '--user-pool-id', pool, '--filter', 'email ^= "admin+creator"', '--output', 'json'))['Users']
print('%-16s test creator users: %d' % ('Cognito', len(users)))
for u in users:
    if APPLY:
        aws('cognito-idp', 'admin-delete-user', '--user-pool-id', pool, '--username', u['Username'])
if APPLY and users: print('   deleted')

owner = json.loads(aws('cognito-idp', 'list-users', '--user-pool-id', pool, '--filter', f'email = "{OWNER_EMAIL}"', '--output', 'json'))['Users']
for u in owner:
    groups = json.loads(aws('cognito-idp', 'admin-list-groups-for-user', '--user-pool-id', pool, '--username', u['Username'], '--output', 'json'))['Groups']
    names = [g['GroupName'] for g in groups]
    print('%-16s %s groups: %s' % ('Cognito', OWNER_EMAIL, ', '.join(names) or '(none)'))
    if APPLY and 'creator' in names:
        aws('cognito-idp', 'admin-remove-user-from-group', '--user-pool-id', pool, '--username', u['Username'], '--group-name', 'creator')
        print('   removed from creator (still in: %s)' % ', '.join(n for n in names if n != 'creator'))
if not APPLY: print('\nDRY RUN - nothing changed. Re-run with --apply to clean.')
