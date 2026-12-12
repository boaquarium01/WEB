ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "birthday" date;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_birthday_month_idx" ON "customers" ((extract(month from "birthday")));
