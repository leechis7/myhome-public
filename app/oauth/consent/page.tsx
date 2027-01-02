import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Container from "@/components/Container";
import ConsentButtons from "@/components/oauth/ConsentButtons";
import { readAuthorize } from "@/lib/oauth/protocol";
import { findClient } from "@/lib/oauth/store";
import { isAdmin } from "@/lib/security/auth";
import { site } from "@/lib/site";
import { mcpOn } from "@/lib/site/settings";

export const metadata: Metadata = {
  title: "AI 도구 연결",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * 동의 화면(MYH-301). AI 도구(ChatGPT · Claude 앱)가 MCP 서버에 연결하려 할 때 관리자에게
 * 묻는다. 누가(앱 이름) · 어디로 돌아가는지(주소의 호스트) · 무엇을 할 수 있는지를 보여 주고,
 * 「허락」 을 눌러야 코드가 나간다.
 *
 * 앱이나 돌아갈 주소를 믿을 수 없으면 돌려보내지 않고 여기서 멈춘다. 그 밖의 잘못된 요청은
 * 오류를 싣고 앱으로 돌려보낸다(lib/oauth/protocol.ts 의 readAuthorize).
 */
export default async function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  if (!(await mcpOn())) notFound();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") params.set(key, first);
  }
  const query = params.toString();
  // 로그인은 /oauth/authorize 가 맡는다 - 이 요청을 적어 두고 로그인으로 보낸다
  if (!(await isAdmin())) redirect(`/oauth/authorize?${query}`);

  const client = await findClient(params.get("client_id"));
  const read = readAuthorize(params, client, site.url);
  if (read.kind === "back") redirect(read.url);
  if (read.kind === "stop" || !client) {
    return (
      <Container>
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-2xl font-semibold tracking-tight">연결할 수 없습니다</h1>
          <p role="alert" className="mt-3 text-sm text-foreground/80">
            {read.kind === "stop" ? read.message : "등록되지 않은 앱입니다."}
          </p>
        </div>
      </Container>
    );
  }

  const back = new URL(read.request.redirectUri);
  return (
    <Container>
      <div className="mx-auto w-full max-w-md">
        <h1 className="text-2xl font-semibold tracking-tight">AI 도구 연결</h1>
        <p className="mt-3 text-sm">
          <strong className="font-semibold">{client.name}</strong> 이(가) 이 홈페이지의 내 공간에 연결하려고 합니다.
        </p>

        <dl className="mt-6 space-y-3 rounded-xl border border-border p-4 text-sm">
          <div>
            <dt className="text-xs text-muted">허락하면 돌아가는 곳</dt>
            <dd className="mt-0.5 break-all font-mono font-semibold">{back.host}</dd>
            <dd className="mt-0.5 break-all font-mono text-xs text-muted">{read.request.redirectUri}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">할 수 있는 일</dt>
            <dd className="mt-0.5">
              할 일 · 메모 · 일정 · 회의 기록 읽기, 할 일 · 메모 · 글 초안 넣기, 남은 할 일 끝내기
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">할 수 없는 일</dt>
            <dd className="mt-0.5">지우기 · 고치기 · 글 공개</dd>
          </div>
        </dl>

        <p className="mt-4 text-xs text-muted">
          이 이름은 앱이 스스로 적어 낸 것입니다. 방금 내가 AI 도구에서 연결을 시작한 것이 아니거나, 돌아가는 곳이 그
          도구의 주소가 아니면 거절하세요. 허락한 뒤에는 환경설정 › 홈페이지 API › MCP 서버에서 언제든 연결을 끊을 수
          있습니다.
        </p>

        <ConsentButtons query={query} />
      </div>
    </Container>
  );
}
