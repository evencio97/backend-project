import { decodeCursor, encodeCursor } from '../cursor';

describe('cursor codec', () => {
  it('round-trips a makeId and stays URL safe', () => {
    for (const makeId of [1, 440, 12321, Number.MAX_SAFE_INTEGER]) {
      const cursor = encodeCursor(makeId);

      expect(decodeCursor(cursor)).toBe(makeId);
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('is opaque — the raw id is not readable in the cursor', () => {
    expect(encodeCursor(440)).not.toContain('440');
  });

  it.each([
    ['empty', ''],
    ['not base64', 'not-base64!!'],
    ['wrong prefix', Buffer.from('other:5').toString('base64url')],
    ['non-numeric id', Buffer.from('make:abc').toString('base64url')],
    ['zero', Buffer.from('make:0').toString('base64url')],
    ['negative', Buffer.from('make:-1').toString('base64url')],
    ['beyond safe integer', Buffer.from('make:99999999999999999999').toString('base64url')],
  ])('rejects a %s cursor rather than silently paging from the start', (_label, cursor) => {
    expect(decodeCursor(cursor)).toBeNull();
  });
});
