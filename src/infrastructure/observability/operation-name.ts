const KNOWN_OPERATIONS = new Set([
  'makes',
  'make',
  'vehicleTypes',
  'latestSync',
  'dataCompleteness',
  'IntrospectionQuery',
]);

export const OTHER_OPERATION = 'other';

export function normaliseOperationName(name: string | null | undefined): string {
  if (name === null || name === undefined || name === '') {
    return OTHER_OPERATION;
  }

  return KNOWN_OPERATIONS.has(name) ? name : OTHER_OPERATION;
}

export function knownOperations(): string[] {
  return [...KNOWN_OPERATIONS];
}
