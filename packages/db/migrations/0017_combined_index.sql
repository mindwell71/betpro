DROP INDEX "ticket_selections_one_per_event";--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_selections_unique_pick" ON "ticket_selections" USING btree ("ticket_id","selection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_selections_one_per_event" ON "ticket_selections" USING btree ("ticket_id","event_id") WHERE "ticket_selections"."combo_group" is null;