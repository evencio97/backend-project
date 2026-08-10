import type { Make } from '../../model/vehicle';
import { countRosterDiff, diffRoster, hasChanges } from '../roster-diff';

const make = (makeId: number, makeName: string): Make => ({ makeId, makeName });

describe('diffRoster', () => {
  it('classifies added, renamed, removed and unchanged', () => {
    const previous = [make(1, 'ALPHA'), make(2, 'BETA'), make(3, 'GAMMA')];
    const incoming = [make(1, 'ALPHA'), make(2, 'BETA RENAMED'), make(4, 'DELTA')];

    const diff = diffRoster(previous, incoming);

    expect(diff.unchanged).toEqual([make(1, 'ALPHA')]);
    expect(diff.renamed).toEqual([{ previous: make(2, 'BETA'), current: make(2, 'BETA RENAMED') }]);
    expect(diff.removed).toEqual([make(3, 'GAMMA')]);
    expect(diff.added).toEqual([make(4, 'DELTA')]);
  });

  it('counts a rename as a change, not as an add plus a remove', () => {
    const diff = diffRoster([make(1, 'OLD')], [make(1, 'NEW')]);

    expect(countRosterDiff(diff)).toEqual({ added: 0, renamed: 1, removed: 0, unchanged: 0 });
    expect(hasChanges(diff)).toBe(true);
  });

  it('reports no changes for the same roster in a different order', () => {
    const previous = [make(1, 'ALPHA'), make(2, 'BETA')];
    const diff = diffRoster(previous, [make(2, 'BETA'), make(1, 'ALPHA')]);

    expect(hasChanges(diff)).toBe(false);
    expect(countRosterDiff(diff)).toEqual({ added: 0, renamed: 0, removed: 0, unchanged: 2 });
  });

  it('treats every make as added on a first sync', () => {
    const diff = diffRoster([], [make(1, 'ALPHA'), make(2, 'BETA')]);

    expect(diff.added).toHaveLength(2);
    expect(hasChanges(diff)).toBe(true);
  });

  it('treats an empty upstream roster as a full removal', () => {
    const diff = diffRoster([make(1, 'ALPHA')], []);

    expect(diff.removed).toEqual([make(1, 'ALPHA')]);
  });
});
