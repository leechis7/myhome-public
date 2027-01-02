import { redirect } from "next/navigation";
import { forgetAfterLogin, isAdmin, rememberAfterLogin } from "@/lib/security/auth";
import { mcpOn } from "@/lib/site/settings";

/**
 * 허락을 청하는 주소(MYH-301). AI 도구가 브라우저를 이리로 보낸다. 여기서는 길만 잡는다:
 * 로그인하지 않았으면 이 요청을 잠깐 적어 두고 로그인으로(로그인하면 동의 화면으로 이어진다),
 * 로그인했으면 동의 화면(/oauth/consent)으로 보낸다. 요청이 맞는지는 동의 화면이 본다.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await mcpOn())) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams.toString();
  if (!(await isAdmin())) {
    await rememberAfterLogin(query);
    redirect("/admin");
  }
  await forgetAfterLogin();
  redirect(`/oauth/consent?${query}`);
}
