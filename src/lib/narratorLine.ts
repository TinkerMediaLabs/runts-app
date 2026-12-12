// What the narrator line shows: up to two names, then "+N more". Names that have an id are tappable (they open the
// narrator's page); until the narrators load, the names saved on the story are shown as plain text.
export const MAX_NARRATOR_NAMES = 2;
export type NarratorName = { id?: string; name: string };

export function narratorLineParts(
  loaded: { id: string; name: string }[] | undefined,
  savedNames: string[] | undefined,
): { names: NarratorName[]; more: number } {
  const all: NarratorName[] = loaded && loaded.length
    ? loaded.filter(n => n.name).map(n => ({ id: n.id, name: n.name }))
    : (savedNames ?? []).filter(Boolean).map(name => ({ name }));
  return { names: all.slice(0, MAX_NARRATOR_NAMES), more: Math.max(0, all.length - MAX_NARRATOR_NAMES) };
}
