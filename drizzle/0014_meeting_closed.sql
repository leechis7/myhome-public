-- 회의 마감(MYH-294). 마감하면 대본의 지난 단계를 지우고 고치는 버튼을 숨긴다.
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;--> statement-breakpoint
COMMENT ON COLUMN meetings.closed_at IS '마감한 때(MYH-294). 녹음으로 다시 받아쓰면 풀린다';
