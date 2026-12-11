CREATE TABLE "auth_ip_failures" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "ip_hash" TEXT NOT NULL,
  "attempted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_ip_failures_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auth_ip_failures_ip_hash_attempted_at_idx" ON "auth_ip_failures" ("ip_hash", "attempted_at");
CREATE INDEX "auth_ip_failures_attempted_at_idx" ON "auth_ip_failures" ("attempted_at");
