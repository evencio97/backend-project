import { buildSchema, parse, specifiedRules, validate } from 'graphql';
import { depthLimit } from '../depth-limit.rule';

const schema = buildSchema(`
  type VehicleType { typeId: ID!, typeName: String! }
  type Make { makeId: ID!, makeName: String!, vehicleTypes: [VehicleType!]!, self: Make }
  type Query { makes: [Make!]!, make(makeId: ID!): Make }
`);

const errorsFor = (query: string, maxDepth: number) =>
  validate(schema, parse(query), [...specifiedRules, depthLimit(maxDepth)]);

describe('depthLimit', () => {
  it('allows a query within the limit', () => {
    expect(errorsFor('{ makes { makeId vehicleTypes { typeId } } }', 5)).toEqual([]);
  });

  it('rejects a query beyond the limit', () => {
    const errors = errorsFor('{ makes { self { self { self { makeId } } } } }', 3);

    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/exceeds maximum depth of 3/);
    expect(errors[0]?.extensions?.['code']).toBe('QUERY_TOO_DEEP');
  });

  it('counts depth through fragment spreads', () => {
    const query = `
      { makes { ...deep } }
      fragment deep on Make { self { self { self { makeId } } } }
    `;

    expect(errorsFor(query, 3)).toHaveLength(1);
  });

  it('does not recurse forever on a self-referential fragment', () => {
    const query = `
      { makes { ...loop } }
      fragment loop on Make { self { ...loop } }
    `;

    expect(() => errorsFor(query, 5)).not.toThrow();
  });

  it('evaluates each operation independently', () => {
    const query = `
      query Shallow { makes { makeId } }
      query Deep { makes { self { self { self { makeId } } } } }
    `;

    const errors = errorsFor(query, 3);

    expect(errors).toHaveLength(1);
  });
});
