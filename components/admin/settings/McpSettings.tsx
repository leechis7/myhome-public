import { revokeMcpGrantAction, saveMcpAction } from "@/app/admin/settings/actions";
import SubmitButton from "@/components/SubmitButton";
import { formatDateTime } from "@/lib/format";
import { listGrants } from "@/lib/oauth/store";
import { site } from "@/lib/site";
import { envSetting, mcpOn } from "@/lib/site/settings";

const primary =
  "rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90";
const button =
  "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5";

const NOTICES: Record<string, string> = {
  saved: "저장했습니다.",
  revoked: "연결을 끊었습니다. 그 앱은 다시 허락을 받아야 합니다.",
};

/**
 * MCP 서버(MYH-301). 켜면 AI 도구가 `/api/mcp` 에 연결한다. 나만 보는 글이 그 AI 도구로
 * 나가므로 처음은 끔. .env 의 MCP_SERVER 가 있으면 그것이 먼저라 잠근다.
 *
 * 연결하는 길은 둘이다: 토큰을 적어 넣는 도구(Claude Code · 오픈클로)는 홈페이지 API 의
 * 토큰으로, 토큰 칸이 없는 앱(ChatGPT · Claude 앱)은 주소만 넣고 이 사이트에 로그인해 허락한다
 * (OAuth). 허락한 앱은 아래 목록에 나오고 여기서 끊는다.
 */
export default async function McpSettings({ notice }: { notice?: string }) {
  const on = await mcpOn();
  const env = envSetting("mcpServer");
  const address = `${site.url}/api/mcp`;
  // DB 에 닿지 못해도(첫 설치 · 마이그레이션 전) 설정 화면은 떠야 한다
  const grants = on ? await listGrants().catch(() => []) : [];
  return (
    <div id="mcp" className="scroll-mt-24">
      <h4 className="text-base font-semibold">MCP 서버</h4>
      <p className="mt-1 text-xs text-muted">
        켜면 MCP 를 지원하는 AI 도구(Claude Code · 오픈클로 · Claude 앱 · ChatGPT)가 연결해 할 일 · 메모 · 일정 ·
        회의 기록 · 글 초안을 다룹니다. 위 API 가 하는 일에 더해 남은 할 일을 끝낼 수 있고, 지우기 · 공개는 할 수
        없습니다. 연결한 AI 도구의 회사(Anthropic · OpenAI 등)가 오간 글을 읽게 됩니다.
      </p>
      {notice && NOTICES[notice] ? (
        <p role="status" className="mt-2 text-sm text-foreground/80">
          {NOTICES[notice]}
        </p>
      ) : null}
      {env ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
          ● .env 의 MCP_SERVER 를 씁니다 ({on ? "켬" : "끔"})
        </p>
      ) : (
        <form action={saveMcpAction} aria-label="MCP 서버" className="mt-3 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="on" value="1" defaultChecked={on} />
            MCP 서버를 연다
          </label>
          <SubmitButton className={primary}>저장</SubmitButton>
        </form>
      )}
      {on ? (
        <>
          <div className="mt-3 text-xs text-muted">
            <p>
              주소: <code className="font-mono text-foreground">{address}</code>
            </p>
            <p className="mt-2">
              <strong className="font-medium text-foreground">Claude Code · 오픈클로</strong> - 위에서 만든 토큰으로
              연결합니다. Claude Code 는 터미널에서:
            </p>
            <code className="mt-1 block overflow-x-auto whitespace-pre rounded bg-foreground/[0.06] px-2 py-1 font-mono">
              {`claude mcp add --transport http myhome ${address} --header "Authorization: Bearer 토큰"`}
            </code>
            <p className="mt-2">
              <strong className="font-medium text-foreground">Claude 앱 · ChatGPT</strong> - 앱의 커넥터(커스텀 MCP
              서버) 추가에 위 주소만 넣습니다. 이 사이트의 로그인 · 동의 화면이 열리고, 「허락」 을 누르면 연결됩니다.
            </p>
            <p className="mt-2">도구를 부른 기록은 앱 기록에 한 줄씩 남습니다(글 내용은 남기지 않습니다).</p>
          </div>

          <h5 className="mt-5 text-sm font-semibold">허락한 앱</h5>
          {grants.length === 0 ? (
            <p className="mt-1 text-xs text-muted">아직 없습니다.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border text-sm">
              {grants.map((grant) => (
                <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{grant.name}</p>
                    <p className="text-xs text-muted">
                      허락 {formatDateTime(grant.createdAt)} · 마지막 사용{" "}
                      {grant.lastUsedAt ? formatDateTime(grant.lastUsedAt) : "없음"}
                    </p>
                  </div>
                  <form action={revokeMcpGrantAction}>
                    <input type="hidden" name="id" value={grant.id} />
                    <SubmitButton className={`${button} text-red-600 dark:text-red-400`}>연결 끊기</SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">
            허락한 앱은 90일 동안 쓰지 않으면 저절로 끊깁니다. 서버를 꺼도 목록은 남고, 다시 켜면 이어서 씁니다.
          </p>
        </>
      ) : null}
    </div>
  );
}
