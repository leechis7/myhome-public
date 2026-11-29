-- 대본으로 AI 가 쓴 회의록(MYH-287). 요약과 같이 암호문이다.
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "minutes" text;--> statement-breakpoint
COMMENT ON COLUMN meetings.minutes IS '암호문. AI 가 쓴 회의록(일시 · 참석자 · 안건 · 논의 · 결정 · 할 일)';
