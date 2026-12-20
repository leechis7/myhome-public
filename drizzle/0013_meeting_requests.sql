-- 회의를 다듬어 달라고 한 요청(MYH-293) - 대본 · 요약 · 회의록마다 기억해 두고 다시 만들 때 읽는다.
CREATE TABLE IF NOT EXISTS "meeting_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"meeting_id" integer NOT NULL REFERENCES "meetings"("id") ON DELETE cascade,
	"target" text NOT NULL,
	"prompt" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meeting_requests_meeting_idx" ON "meeting_requests" USING btree ("meeting_id","target");--> statement-breakpoint
COMMENT ON TABLE meeting_requests IS '회의 다듬기 요청(MYH-293). transcript · summary · minutes';
