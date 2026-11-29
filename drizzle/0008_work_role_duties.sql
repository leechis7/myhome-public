-- 수행 업무의 역할 · 담당 업무. 전에는 summary 에 섞어 적었다.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "role" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "duties" text;--> statement-breakpoint
COMMENT ON COLUMN projects.role IS '맡은 역할(PM, 개발자 등)';--> statement-breakpoint
COMMENT ON COLUMN projects.duties IS '맡은 일(요구 분석, 화면 설계 등)';
