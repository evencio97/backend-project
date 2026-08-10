import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseVpicXml } from '../../../infrastructure/vpic/xml-parser';
import { SchemaValidationError } from '../../errors/domain-error';
import { parseMakes } from '../makes';

const fixture = (name: string) =>
  parseVpicXml(readFileSync(join(__dirname, '../../../../test/fixtures', name), 'utf8'));

describe('parseMakes', () => {
  it('transforms the real getallmakes payload', () => {
    const { makes, skipped, declaredCount } = parseMakes(fixture('makes.xml'));

    expect(skipped).toEqual([]);
    expect(makes).toHaveLength(5);
    expect(makes[0]).toEqual({ makeId: 12858, makeName: '#1 ALPINE CUSTOMS' });
    expect(declaredCount).toBe(12321);
  });

  it('accepts a single entry that was not wrapped in an array', () => {
    const raw = {
      Response: { Results: { AllVehicleMakes: { Make_ID: '7', Make_Name: '  SOLO  ' } } },
    };

    expect(parseMakes(raw).makes).toEqual([{ makeId: 7, makeName: 'SOLO' }]);
  });

  it('skips a malformed entry instead of discarding the whole batch', () => {
    const raw = {
      Response: {
        Results: {
          AllVehicleMakes: [
            { Make_ID: '1', Make_Name: 'GOOD' },
            { Make_ID: 'not-a-number', Make_Name: 'BAD ID' },
            { Make_ID: '3', Make_Name: '   ' },
            { Make_Name: 'NO ID' },
            { Make_ID: '4', Make_Name: 'ALSO GOOD' },
          ],
        },
      },
    };

    const { makes, skipped } = parseMakes(raw);

    expect(makes).toEqual([
      { makeId: 1, makeName: 'GOOD' },
      { makeId: 4, makeName: 'ALSO GOOD' },
    ]);
    expect(skipped.map((s) => s.index)).toEqual([1, 2, 3]);
  });

  it('rejects ids that are not whole positive numbers', () => {
    const raw = {
      Response: {
        Results: {
          AllVehicleMakes: [
            { Make_ID: '12abc', Make_Name: 'A' },
            { Make_ID: '-5', Make_Name: 'B' },
            { Make_ID: '1.5', Make_Name: 'C' },
            { Make_ID: '0', Make_Name: 'D' },
          ],
        },
      },
    };

    expect(parseMakes(raw).makes).toEqual([]);
  });

  it('keeps the first of a duplicated makeId', () => {
    const raw = {
      Response: {
        Results: {
          AllVehicleMakes: [
            { Make_ID: '1', Make_Name: 'FIRST' },
            { Make_ID: '1', Make_Name: 'SECOND' },
          ],
        },
      },
    };

    const { makes, skipped } = parseMakes(raw);

    expect(makes).toEqual([{ makeId: 1, makeName: 'FIRST' }]);
    expect(skipped[0]?.reason).toMatch(/duplicate/);
  });

  it('throws when the envelope itself is wrong — that is a contract change', () => {
    expect(() => parseMakes({ Unexpected: {} })).toThrow(SchemaValidationError);
    expect(() => parseMakes(null)).toThrow(SchemaValidationError);
    expect(() => parseMakes('<html>error</html>')).toThrow(SchemaValidationError);
  });

  it('reports a null declaredCount when upstream omits it or it is unusable', () => {
    expect(parseMakes({ Response: { Results: '' } }).declaredCount).toBeNull();
    expect(parseMakes({ Response: { Count: 'many', Results: '' } }).declaredCount).toBeNull();
    expect(parseMakes({ Response: { Count: '-1', Results: '' } }).declaredCount).toBeNull();
    expect(parseMakes({ Response: { Count: '1.5', Results: '' } }).declaredCount).toBeNull();
  });
});
