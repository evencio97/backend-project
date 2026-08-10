#!/bin/sh
set -e

echo '{"level":30,"event":"migrate_start","msg":"applying database migrations"}'
npx prisma migrate deploy
echo '{"level":30,"event":"migrate_done","msg":"database migrations applied"}'

exec "$@"
