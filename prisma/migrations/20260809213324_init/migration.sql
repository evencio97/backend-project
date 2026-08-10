-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateEnum
CREATE TYPE "SyncTrigger" AS ENUM ('STARTUP', 'CRON', 'MANUAL', 'ON_DEMAND');

-- CreateEnum
CREATE TYPE "SyncMode" AS ENUM ('APPLY', 'DRY_RUN');

-- CreateEnum
CREATE TYPE "SyncScope" AS ENUM ('ROSTER', 'TYPES', 'FULL');

-- CreateEnum
CREATE TYPE "SyncStatus" AS ENUM ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- CreateTable
CREATE TABLE "make" (
    "make_id" INTEGER NOT NULL,
    "make_name" TEXT NOT NULL,
    "types_digest" CHAR(64),
    "types_synced_at" TIMESTAMP(3),
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "make_pkey" PRIMARY KEY ("make_id")
);

-- CreateTable
CREATE TABLE "vehicle_type" (
    "type_id" INTEGER NOT NULL,
    "type_name" TEXT NOT NULL,

    CONSTRAINT "vehicle_type_pkey" PRIMARY KEY ("type_id")
);

-- CreateTable
CREATE TABLE "make_vehicle_type" (
    "make_id" INTEGER NOT NULL,
    "type_id" INTEGER NOT NULL,

    CONSTRAINT "make_vehicle_type_pkey" PRIMARY KEY ("make_id","type_id")
);

-- CreateTable
CREATE TABLE "sync_run" (
    "id" TEXT NOT NULL,
    "trigger" "SyncTrigger" NOT NULL,
    "mode" "SyncMode" NOT NULL DEFAULT 'APPLY',
    "scope" "SyncScope" NOT NULL DEFAULT 'FULL',
    "status" "SyncStatus" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "makes_digest" CHAR(64),
    "previous_makes_digest" CHAR(64),
    "roster_changed" BOOLEAN,
    "makes_total" INTEGER NOT NULL DEFAULT 0,
    "makes_added" INTEGER NOT NULL DEFAULT 0,
    "makes_renamed" INTEGER NOT NULL DEFAULT 0,
    "makes_removed" INTEGER NOT NULL DEFAULT 0,
    "makes_unchanged" INTEGER NOT NULL DEFAULT 0,
    "types_fetched" INTEGER NOT NULL DEFAULT 0,
    "types_changed" INTEGER NOT NULL DEFAULT 0,
    "types_unchanged" INTEGER NOT NULL DEFAULT 0,
    "types_failed" INTEGER NOT NULL DEFAULT 0,
    "skipped_entries" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "details" JSONB,

    CONSTRAINT "sync_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "make_types_synced_at_idx" ON "make"("types_synced_at");

-- CreateIndex
CREATE INDEX "make_deleted_at_idx" ON "make"("deleted_at");

-- CreateIndex
CREATE INDEX "make_make_name_idx" ON "make" USING GIN ("make_name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "make_vehicle_type_type_id_idx" ON "make_vehicle_type"("type_id");

-- CreateIndex
CREATE INDEX "sync_run_started_at_idx" ON "sync_run"("started_at" DESC);

-- CreateIndex
CREATE INDEX "sync_run_status_started_at_idx" ON "sync_run"("status", "started_at" DESC);

-- AddForeignKey
ALTER TABLE "make_vehicle_type" ADD CONSTRAINT "make_vehicle_type_make_id_fkey" FOREIGN KEY ("make_id") REFERENCES "make"("make_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "make_vehicle_type" ADD CONSTRAINT "make_vehicle_type_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "vehicle_type"("type_id") ON DELETE CASCADE ON UPDATE CASCADE;
