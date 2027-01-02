-- MCP 서버에 OAuth 로 붙는 AI 도구(MYH-301). ChatGPT · Claude 앱이 연결할 때 스스로 등록한다.
CREATE TABLE IF NOT EXISTS "oauth_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"redirect_uris" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone
);--> statement-breakpoint
-- 관리자가 허락한 연결(MYH-301). 인가 코드 · 접근 토큰 · 갱신 토큰은 sha256 만 둔다.
CREATE TABLE IF NOT EXISTS "oauth_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_clients"("id") ON DELETE cascade,
	"scope" text NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_challenge" text,
	"redirect_uri" text,
	"access_hash" text,
	"access_expires_at" timestamp with time zone,
	"refresh_hash" text,
	"refresh_expires_at" timestamp with time zone,
	"prev_refresh_hash" text,
	"rotated_at" timestamp with time zone,
	"rotation_nonce" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_grants_code_key" ON "oauth_grants" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_grants_access_key" ON "oauth_grants" USING btree ("access_hash");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_grants_refresh_key" ON "oauth_grants" USING btree ("refresh_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_grants_prev_refresh_idx" ON "oauth_grants" USING btree ("prev_refresh_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_grants_client_idx" ON "oauth_grants" USING btree ("client_id");--> statement-breakpoint
COMMENT ON TABLE oauth_clients IS 'MCP 서버에 OAuth 로 붙는 AI 도구(MYH-301)';--> statement-breakpoint
COMMENT ON TABLE oauth_grants IS '관리자가 허락한 MCP 연결(MYH-301). 코드 · 토큰은 sha256';
