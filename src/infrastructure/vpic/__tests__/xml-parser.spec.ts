import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { XmlParseError } from '../../../domain/errors/domain-error';
import { parseVpicXml } from '../xml-parser';

const read = (name: string) =>
  readFileSync(join(__dirname, '../../../../test/fixtures', name), 'utf8');

describe('parseVpicXml', () => {
  it('normalises a single repeated element to an array', () => {
    const parsed = parseVpicXml(read('types-single.xml')) as {
      Response: { Results: { VehicleTypesForMakeIds: unknown } };
    };

    expect(Array.isArray(parsed.Response.Results.VehicleTypesForMakeIds)).toBe(true);
  });

  it('yields an empty string for a self-closing <Results />', () => {
    const parsed = parseVpicXml(read('types-empty.xml')) as { Response: { Results: unknown } };

    expect(parsed.Response.Results).toBe('');
  });

  it('leaves numeric-looking values as strings', () => {
    const parsed = parseVpicXml(read('makes.xml')) as {
      Response: { Count: unknown; Results: { AllVehicleMakes: { Make_ID: unknown }[] } };
    };

    expect(typeof parsed.Response.Count).toBe('string');
    expect(typeof parsed.Response.Results.AllVehicleMakes[0]?.Make_ID).toBe('string');
  });

  it.each([
    ['malformed XML', '<Response><Count>1</Coun'],
    ['an empty body', '   '],
    ['an HTML error page', '<html><body>502 Bad Gateway</body>'],
  ])('rejects %s', (_label, body) => {
    expect(() => parseVpicXml(body)).toThrow(XmlParseError);
  });
});
