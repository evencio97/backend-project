export type ErrorCode =
  'UPSTREAM_TRANSIENT' | 'UPSTREAM_PERMANENT' | 'XML_PARSE' | 'SCHEMA_VALIDATION' | 'PERSISTENCE';

export abstract class DomainError extends Error {
  abstract readonly code: ErrorCode;
  abstract readonly retryable: boolean;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class TransientUpstreamError extends DomainError {
  readonly code = 'UPSTREAM_TRANSIENT';
  readonly retryable = true;
}

export class PermanentUpstreamError extends DomainError {
  readonly code = 'UPSTREAM_PERMANENT';
  readonly retryable = false;
}

export class XmlParseError extends DomainError {
  readonly code = 'XML_PARSE';
  readonly retryable = false;
}

export class SchemaValidationError extends DomainError {
  readonly code = 'SCHEMA_VALIDATION';
  readonly retryable = false;
}

export class PersistenceError extends DomainError {
  readonly code = 'PERSISTENCE';
  readonly retryable = true;
}

const TRANSIENT_CLIENT_STATUSES = new Set([408, 429]);

export function upstreamErrorFor(status: number, message: string): DomainError {
  const transient = status >= 500 || TRANSIENT_CLIENT_STATUSES.has(status);
  return transient ? new TransientUpstreamError(message) : new PermanentUpstreamError(message);
}

export function isRetryable(error: unknown): boolean {
  return error instanceof DomainError && error.retryable;
}
