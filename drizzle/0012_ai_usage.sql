-- AI 를 부른 기록(MYH-289) - 엔진 · 모델 · 일마다 토큰 · 소리 길이와 어림 비용. 보낸 글은 남기지 않는다.
CREATE TABLE IF NOT EXISTS "ai_usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"engine" text NOT NULL,
	"model" text NOT NULL,
	"task" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"seconds" double precision DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_at_idx" ON "ai_usage" USING btree ("at");--> statement-breakpoint
COMMENT ON TABLE ai_usage IS 'AI 를 부른 기록(MYH-289). 이번 달 사용량 · 어림 비용';
