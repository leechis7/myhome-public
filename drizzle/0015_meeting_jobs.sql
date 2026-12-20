-- 회의의 AI 일을 뒤에서 한다(MYH-294). 하는 일 · 시작한 때 · 실패한 까닭을 회의에 둔다.
-- 예전의 「다시 받아쓰는 중」(relistening)은 job = 'relisten' 으로 옮기고 지운다.
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "job" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "job_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "job_error" text;--> statement-breakpoint
-- 회의마다 참석자 · 용어집(MYH-294). 암호문
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "participants" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "glossary" text;--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'meetings' AND column_name = 'relistening') THEN
    UPDATE "meetings" SET "job" = 'relisten', "job_at" = now() WHERE "relistening";
    ALTER TABLE "meetings" DROP COLUMN "relistening";
  END IF;
END $$;--> statement-breakpoint
COMMENT ON COLUMN meetings.job IS '뒤에서 하는 AI 일(MYH-294). 없으면 NULL';--> statement-breakpoint
COMMENT ON COLUMN meetings.job_error IS '마지막 AI 일이 실패한 까닭(MYH-294)';--> statement-breakpoint
COMMENT ON COLUMN meetings.participants IS '암호문. 회의 참석자(MYH-294)';--> statement-breakpoint
COMMENT ON COLUMN meetings.glossary IS '암호문. 이 회의의 용어집(MYH-294)';
