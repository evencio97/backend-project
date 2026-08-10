import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { XmlParseError } from '../../domain/errors/domain-error';

const parser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,

  parseTagValue: false,
  isArray: (name) => new Set(['AllVehicleMakes', 'VehicleTypesForMakeIds']).has(name),
});

export function parseVpicXml(xml: string): unknown {
  if (xml.trim() === '') {
    throw new XmlParseError('Empty response body');
  }

  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    throw new XmlParseError(`Malformed XML: ${validation.err.msg} (line ${validation.err.line})`);
  }

  try {
    return parser.parse(xml);
  } catch (cause) {
    throw new XmlParseError('Failed to parse XML response', { cause });
  }
}
