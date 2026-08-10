import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseVpicXml } from '../../../infrastructure/vpic/xml-parser';
import { SchemaValidationError } from '../../errors/domain-error';
import { parseVehicleTypes } from '../vehicle-types';

const fixture = (name: string) =>
  parseVpicXml(readFileSync(join(__dirname, '../../../../test/fixtures', name), 'utf8'));

describe('parseVehicleTypes', () => {
  it('transforms a real multi-type payload, punctuation intact', () => {
    const { vehicleTypes, skipped, declaredCount } = parseVehicleTypes(fixture('types-multi.xml'));

    expect(skipped).toEqual([]);
    expect(declaredCount).toBe(4);
    expect(vehicleTypes).toEqual([
      { typeId: 1, typeName: 'Motorcycle' },
      { typeId: 2, typeName: 'Passenger Car' },
      { typeId: 3, typeName: 'Truck' },
      { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
    ]);
  });

  it('treats a real empty <Results /> as no types, not an error', () => {
    const { vehicleTypes, skipped, declaredCount } = parseVehicleTypes(fixture('types-empty.xml'));

    expect(vehicleTypes).toEqual([]);
    expect(skipped).toEqual([]);
    expect(declaredCount).toBe(0);
  });

  it('accepts a single entry that was not wrapped in an array', () => {
    const raw = {
      Response: {
        Results: { VehicleTypesForMakeIds: { VehicleTypeId: '2', VehicleTypeName: 'Car' } },
      },
    };

    expect(parseVehicleTypes(raw).vehicleTypes).toEqual([{ typeId: 2, typeName: 'Car' }]);
  });

  it('skips malformed and incomplete entries, keeping the rest', () => {
    const raw = {
      Response: {
        Results: {
          VehicleTypesForMakeIds: [
            { VehicleTypeId: '1', VehicleTypeName: 'Motorcycle' },
            { VehicleTypeId: 'x', VehicleTypeName: 'Bad' },
            { VehicleTypeId: '3', VehicleTypeName: '' },
            {},
            { VehicleTypeId: '2' },
            { VehicleTypeName: 'Orphan' },
            { VehicleTypeId: '4', VehicleTypeName: 'Truck' },
          ],
        },
      },
    };

    const { vehicleTypes, skipped } = parseVehicleTypes(raw);

    expect(vehicleTypes).toEqual([
      { typeId: 1, typeName: 'Motorcycle' },
      { typeId: 4, typeName: 'Truck' },
    ]);
    expect(skipped).toHaveLength(5);
  });

  it('dedupes a repeated type id', () => {
    const raw = {
      Response: {
        Results: {
          VehicleTypesForMakeIds: [
            { VehicleTypeId: '2', VehicleTypeName: 'Passenger Car' },
            { VehicleTypeId: '2', VehicleTypeName: 'Passenger Car' },
          ],
        },
      },
    };

    expect(parseVehicleTypes(raw).vehicleTypes).toHaveLength(1);
  });

  it('throws on an unexpected envelope', () => {
    expect(() => parseVehicleTypes({ Nope: true })).toThrow(SchemaValidationError);
  });
});
