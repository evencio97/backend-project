const PREFIX = 'make:';

export function encodeCursor(makeId: number): string {
  return Buffer.from(`${PREFIX}${makeId}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): number | null {
  if (cursor === '') {
    return null;
  }

  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');

  if (!decoded.startsWith(PREFIX)) {
    return null;
  }

  const raw = decoded.slice(PREFIX.length);
  if (!/^\d+$/.test(raw)) {
    return null;
  }

  const makeId = Number(raw);
  return Number.isSafeInteger(makeId) && makeId > 0 ? makeId : null;
}
