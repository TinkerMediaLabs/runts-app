import { narratorLineParts } from '../lib/narratorLine';

describe('narratorLineParts', () => {
  const two = [{ id: 'n1', name: 'Ann' }, { id: 'n2', name: 'Bo' }];
  it('shows one or two loaded narrators with their ids', () => {
    expect(narratorLineParts([two[0]], ['x'])).toEqual({ names: [{ id: 'n1', name: 'Ann' }], more: 0 });
    expect(narratorLineParts(two, undefined)).toEqual({ names: [{ id: 'n1', name: 'Ann' }, { id: 'n2', name: 'Bo' }], more: 0 });
  });
  it('shows two names and "+N more" for a bigger cast', () => {
    const cast = [...two, { id: 'n3', name: 'Cy' }, { id: 'n4', name: 'Di' }];
    expect(narratorLineParts(cast, undefined)).toEqual({ names: [{ id: 'n1', name: 'Ann' }, { id: 'n2', name: 'Bo' }], more: 2 });
  });
  it('uses the saved names (no ids, so not tappable) until the narrators load', () => {
    expect(narratorLineParts(undefined, ['Ann', 'Bo', 'Cy'])).toEqual({ names: [{ name: 'Ann' }, { name: 'Bo' }], more: 1 });
    expect(narratorLineParts([], ['Ann'])).toEqual({ names: [{ name: 'Ann' }], more: 0 });
  });
  it('shows nothing when there are no narrators at all, and skips blank names', () => {
    expect(narratorLineParts(undefined, undefined)).toEqual({ names: [], more: 0 });
    expect(narratorLineParts([{ id: 'n1', name: '' }], [''])).toEqual({ names: [], more: 0 });
  });
});
