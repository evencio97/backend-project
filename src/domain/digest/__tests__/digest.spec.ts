import type { Make, VehicleType } from '../../model/vehicle';
import { canonicalizeMakes, rosterDigest, vehicleTypesDigest } from '../digest';

const makes: Make[] = [
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 12858, makeName: '#1 ALPINE CUSTOMS' },
  { makeId: 474, makeName: 'HONDA' },
];

const types: VehicleType[] = [
  { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
  { typeId: 2, typeName: 'Passenger Car' },
];

describe('digests', () => {
  it('is stable across reordering — upstream order is not a change', () => {
    const shuffled = [makes[1]!, makes[2]!, makes[0]!];

    expect(rosterDigest(shuffled)).toBe(rosterDigest(makes));
    expect(vehicleTypesDigest([types[1]!, types[0]!])).toBe(vehicleTypesDigest(types));
  });

  it('changes when a name changes, or an entry is added or removed', () => {
    const renamed = [{ makeId: 440, makeName: 'ASTON MARTIN LAGONDA' }, makes[1]!, makes[2]!];

    expect(rosterDigest(renamed)).not.toBe(rosterDigest(makes));
    expect(rosterDigest([...makes, { makeId: 1, makeName: 'NEW' }])).not.toBe(rosterDigest(makes));
    expect(rosterDigest(makes.slice(1))).not.toBe(rosterDigest(makes));
  });

  it('distinguishes records a printable delimiter would collide', () => {
    const a: Make[] = [
      { makeId: 1, makeName: 'A|2' },
      { makeId: 3, makeName: 'B' },
    ];
    const b: Make[] = [
      { makeId: 1, makeName: 'A' },
      { makeId: 2, makeName: '3|B' },
    ];

    expect(rosterDigest(a)).not.toBe(rosterDigest(b));
  });

  it('sorts numerically rather than lexicographically', () => {
    const canonical = canonicalizeMakes(makes);

    expect(canonical.split('\n').map((line) => line.split('\u001F')[0])).toEqual([
      '440',
      '474',
      '12858',
    ]);
  });
});
