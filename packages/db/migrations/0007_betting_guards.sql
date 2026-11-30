ALTER TABLE "tickets" ADD COLUMN "client_request_id" varchar(64) NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "selections_market_label_uq" ON "selections" USING btree ("market_id","label");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_client_request_uq" ON "tickets" USING btree ("user_id","client_request_id");