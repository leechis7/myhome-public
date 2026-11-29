import type { MetadataRoute } from "next";
import { getSite } from "@/lib/site/info";

/**
 * 홈 화면에 추가했을 때 앱처럼 열리게 한다.
 * 아이콘은 /icon, /apple-icon 이 만들어 준다.
 *
 * 홈 화면 아이콘을 길게 누르면 「회의 녹음」 이 바로 나온다(MYH-288). 이 파일은
 * 방문자도 받지만(브라우저가 쿠키 없이 가져온다) 열어도 관리자 로그인이 필요하다.
 */
// 사이트 정보를 DB 에서 읽는다. 빌드 때 미리 만들면 보기 값이 박힌다
export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const info = await getSite();
  return {
    name: info.title,
    short_name: info.name,
    description: info.description,
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    lang: "ko",
    icons: [
      { src: "/icon", sizes: "64x64", type: "image/png" },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "회의 녹음",
        short_name: "회의",
        description: "회의를 녹음하며 받아씁니다",
        url: "/admin/ai/meetings",
        icons: [{ src: "/icon", sizes: "64x64", type: "image/png" }],
      },
    ],
  };
}
