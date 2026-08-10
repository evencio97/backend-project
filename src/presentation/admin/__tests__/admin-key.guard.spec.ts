import { NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { buildConfig } from '../../../config/configuration';
import { validateEnv } from '../../../config/env.schema';
import { AdminKeyGuard } from '../admin-key.guard';

const VALID_KEY = 'a-sufficiently-long-admin-key';

const configWith = (key?: string) =>
  buildConfig(
    validateEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      ...(key === undefined ? {} : { ADMIN_API_KEY: key }),
    }),
  );

const contextWith = (header?: string | string[]): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ headers: header === undefined ? {} : { 'x-admin-key': header } }),
    }),
  }) as unknown as ExecutionContext;

describe('AdminKeyGuard', () => {
  it('accepts the configured key', () => {
    const guard = new AdminKeyGuard(configWith(VALID_KEY));

    expect(guard.canActivate(contextWith(VALID_KEY))).toBe(true);
  });

  it('fails closed when no key is configured', () => {
    const guard = new AdminKeyGuard(configWith());

    expect(() => guard.canActivate(contextWith(VALID_KEY))).toThrow(NotFoundException);
  });

  it('rejects a missing header', () => {
    const guard = new AdminKeyGuard(configWith(VALID_KEY));

    expect(() => guard.canActivate(contextWith())).toThrow(NotFoundException);
  });

  it.each([
    ['same length', 'b'.repeat(VALID_KEY.length)],
    ['shorter', 'short'],
    ['longer', `${VALID_KEY}extra`],
    ['a prefix of the real key', VALID_KEY.slice(0, -1)],
  ])('rejects a wrong key that is %s', (_label, candidate) => {
    const guard = new AdminKeyGuard(configWith(VALID_KEY));

    expect(() => guard.canActivate(contextWith(candidate))).toThrow(NotFoundException);
  });

  it('uses the first value when the header is repeated', () => {
    const guard = new AdminKeyGuard(configWith(VALID_KEY));

    expect(guard.canActivate(contextWith([VALID_KEY, 'ignored']))).toBe(true);
    expect(() => guard.canActivate(contextWith(['wrong', VALID_KEY]))).toThrow(NotFoundException);
  });

  it('answers 404, never 401 — the surface is not advertised', () => {
    const guard = new AdminKeyGuard(configWith(VALID_KEY));

    expect(() => guard.canActivate(contextWith('nope'))).toThrow(
      expect.objectContaining({ status: 404 }) as Error,
    );
  });
});
