import type { Make } from '../model/vehicle';

export interface RenamedMake {
  readonly previous: Make;
  readonly current: Make;
}

export interface RosterDiff {
  readonly added: Make[];
  readonly renamed: RenamedMake[];
  readonly removed: Make[];
  readonly unchanged: Make[];
}

export interface RosterDiffCounts {
  readonly added: number;
  readonly renamed: number;
  readonly removed: number;
  readonly unchanged: number;
}

export function diffRoster(previous: readonly Make[], incoming: readonly Make[]): RosterDiff {
  const previousById = new Map(previous.map((make) => [make.makeId, make]));
  const incomingIds = new Set<number>();

  const added: Make[] = [];
  const renamed: RenamedMake[] = [];
  const unchanged: Make[] = [];

  for (const make of incoming) {
    incomingIds.add(make.makeId);
    const existing = previousById.get(make.makeId);

    if (existing === undefined) {
      added.push(make);
    } else if (existing.makeName !== make.makeName) {
      renamed.push({ previous: existing, current: make });
    } else {
      unchanged.push(make);
    }
  }

  const removed = previous.filter((make) => !incomingIds.has(make.makeId));

  return { added, renamed, removed, unchanged };
}

export function countRosterDiff(diff: RosterDiff): RosterDiffCounts {
  return {
    added: diff.added.length,
    renamed: diff.renamed.length,
    removed: diff.removed.length,
    unchanged: diff.unchanged.length,
  };
}

export function hasChanges(diff: RosterDiff): boolean {
  return diff.added.length > 0 || diff.renamed.length > 0 || diff.removed.length > 0;
}
