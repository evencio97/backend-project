import type { MakeWithTypes } from '../vehicle';
import { toUnifiedMake, toUnifiedMakes } from '../vehicle';

const REQUIRED_SHAPE = [
  {
    makeId: 'string',
    makeName: 'string',
    vehicleTypes: [{ typeId: 'string', typeName: 'string' }],
  },
];

const sample: MakeWithTypes = {
  makeId: 440,
  makeName: 'ASTON MARTIN',
  vehicleTypes: [
    { typeId: 2, typeName: 'Passenger Car' },
    { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
  ],
};

function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.length === 0 ? [] : [shapeOf(value[0])];
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, shapeOf(nested)]));
  }
  return typeof value;
}

describe('unified projection', () => {
  it('produces the required shape, field for field', () => {
    expect(shapeOf(toUnifiedMakes([sample]))).toEqual(REQUIRED_SHAPE);
  });

  it('emits identifiers as strings, since the required shape quotes them', () => {
    const unified = toUnifiedMake(sample);

    expect(unified.makeId).toBe('440');
    expect(unified.vehicleTypes[0]?.typeId).toBe('2');
  });

  it('orders keys the way the required shape declares them', () => {
    const unified = toUnifiedMake(sample);

    expect(Object.keys(unified)).toEqual(['makeId', 'makeName', 'vehicleTypes']);
    expect(Object.keys(unified.vehicleTypes[0]!)).toEqual(['typeId', 'typeName']);
  });

  it('emits no extra fields — internal sync state must not leak', () => {
    const withExtras = { ...sample, typesSyncedAt: new Date(), typesDigest: 'abc' };

    expect(Object.keys(toUnifiedMake(withExtras))).toEqual(['makeId', 'makeName', 'vehicleTypes']);
  });

  it('represents a make with no types as an empty array', () => {
    const unified = toUnifiedMake({ makeId: 1, makeName: 'NO TYPES', vehicleTypes: [] });

    expect(unified.vehicleTypes).toEqual([]);
  });
});
