ALTER TABLE "shipping_methods" ADD COLUMN IF NOT EXISTS "logistics_sub_type" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "logistics" jsonb;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_logistics_trade_no_idx" ON "orders" (("logistics"->>'merchantTradeNo'));--> statement-breakpoint
INSERT INTO "shipping_methods" ("code", "name", "fee", "free_shipping_threshold", "is_active", "sort_order", "logistics_sub_type")
VALUES ('cvs-711', '7-ELEVEN 超商取貨', 60, 799, true, 1, 'UNIMARTC2C'), ('cvs-family', '全家超商取貨', 60, 799, true, 2, 'FAMIC2C')
ON CONFLICT ("code") DO NOTHING;
