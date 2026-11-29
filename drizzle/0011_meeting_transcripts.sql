-- 대본의 단계별 사본(MYH-287) - 처음 · 다시 받아쓴 것 · 다듬은 것을 비교하려고 남긴다.
CREATE TABLE IF NOT EXISTS "meeting_transcripts" (
	"id" serial PRIMARY KEY NOT NULL,
	"meeting_id" integer NOT NULL REFERENCES "meetings"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"lines" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meeting_transcripts_kind_key" ON "meeting_transcripts" USING btree ("meeting_id","kind");--> statement-breakpoint
COMMENT ON TABLE meeting_transcripts IS '회의 대본의 단계별 사본(MYH-287). live · relisten · polish';
