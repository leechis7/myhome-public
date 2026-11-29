-- 회의가 끝난 뒤 전체 녹음으로 다시 받아쓰는 중인가(MYH-287).
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "relistening" boolean DEFAULT false NOT NULL;--> statement-breakpoint
COMMENT ON COLUMN meetings.relistening IS '끝난 뒤 전체 녹음으로 다시 받아쓰는 중(MYH-287)';
