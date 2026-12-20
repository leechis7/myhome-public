import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Container from "@/components/Container";
import AiUsage from "@/components/admin/AiUsage";
import { readMonth } from "@/lib/ai/usage-month";
import { isAdmin } from "@/lib/security/auth";

export const metadata: Metadata = {
  title: "AI 사용량",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * AI 사용량(MYH-295). 설정이 아니라 보는 화면이라 환경설정에서 AI 의 탭으로 옮겼다.
 * ?month=2026-11 로 지난 달을, ?page=2 로 상세 목록의 다음 쪽을 본다
 */
export default async function AiUsagePage({ searchParams }: PageProps<"/admin/ai/usage">) {
  if (!(await isAdmin())) redirect("/admin");
  const q = await searchParams;
  const page = Number(q.page);
  return (
    <Container>
      <AiUsage month={readMonth(q.month)} page={Number.isSafeInteger(page) && page > 1 ? page : 1} />
    </Container>
  );
}
