#!/usr/bin/env python3
"""
One-time cleanup: remove the experimental 'year' tags (Tag rows with tagType = 'year') and the StoryTag links that
point at them. Years are NOT tags any more: a story's published year is served by Story.liveYear (see spec).
Dry run by default.

  python3 scripts/removeYearTags.py dev                 # dry run: lists what it would remove
  python3 scripts/removeYearTags.py dev --apply         # deletes the links, waits 2 minutes, deletes the tags

Order matters: the links go first so the tag-count job settles, then the tags (same order as removeStubTags.py).
After --apply, run `python3 scripts/removeStubTags.py <env>` (dry run) and confirm it reports 0 stubs.
Touches only Tag rows whose tagType is exactly 'year' and StoryTag rows whose tagId is one of those tags.
<env> is dev | staging | production.
"""
import json, sys, time
from tableSafety import aws, table, SUFFIX
from removeStubTags import delete_ids


def query_all(name, index, key_attr, key_val, proj):
    items, key = [], None
    while True:
        a = ['query', '--table-name', name, '--index-name', index,
             '--key-condition-expression', '#k = :v',
             '--expression-attribute-names', json.dumps({'#k': key_attr}),
             '--expression-attribute-values', json.dumps({':v': {'S': key_val}}),
             '--projection-expression', proj]
        if key: a += ['--exclusive-start-key', json.dumps(key)]
        r = aws(*a)
        items += r['Items']; key = r.get('LastEvaluatedKey')
        if not key: return items


def find(tag_t, link_t):
    tags = query_all(tag_t, 'byTypeAndName', 'tagType', 'year', 'id, tagType')
    links = []
    for t in tags:
        links += query_all(link_t, 'byTagId', 'tagId', t['id']['S'], 'id, tagId, storyId')
    return tags, links


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[1] not in SUFFIX: sys.exit(__doc__)
    env, apply = sys.argv[1], '--apply' in sys.argv
    tag_t, link_t = table('Tag', env), table('StoryTag', env)
    tags, links = find(tag_t, link_t)
    print(f'{env}: {len(tags)} year tag(s), {len(links)} link(s) to them')
    if not apply:
        print('Dry run. Nothing changed. Add --apply to delete them.')
        sys.exit(0)
    delete_ids(link_t, [l['id']['S'] for l in links])
    print(f'Deleted {len(links)} link(s). Waiting 2 minutes for the count job to settle...')
    time.sleep(120)
    tags, _ = find(tag_t, link_t)
    delete_ids(tag_t, [t['id']['S'] for t in tags])
    print(f'Deleted {len(tags)} year tag(s). Now run: python3 scripts/removeStubTags.py {env}  (dry run; expect 0 stubs)')
