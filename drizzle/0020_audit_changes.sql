ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "changes" jsonb;
