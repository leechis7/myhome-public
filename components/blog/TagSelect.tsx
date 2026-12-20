"use client";

import { useRouter } from "next/navigation";

type Tag = { tag: string; count: number };

/**
 * 태그 고르기(MYH-290). 태그가 많아 버튼 나열 대신 드롭다운. 고르면 바로 그 폼을
 * 보낸다(빈 칸은 주소에서 뺀다). 자바스크립트가 없으면 옆 「검색」 버튼으로 보낸다.
 */
export default function TagSelect({ tags, activeTag }: { tags: Tag[]; activeTag?: string }) {
  const router = useRouter();
  function go(form: HTMLFormElement | null) {
    if (!form) return;
    const next = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (typeof value === "string" && value.trim()) next.set(key, value.trim());
    }
    const query = next.toString();
    router.push(query ? `/blog?${query}` : "/blog");
  }
  return (
    <select
      name="tag"
      defaultValue={activeTag ?? ""}
      aria-label="태그"
      onChange={(e) => go(e.currentTarget.form)}
      className="max-w-[40%] shrink-0 rounded-lg border border-border bg-background px-2 py-2 text-sm outline-none focus:border-foreground/40"
    >
      <option value="">전체 태그</option>
      {tags.map(({ tag, count }) => (
        <option key={tag} value={tag}>
          {tag} ({count})
        </option>
      ))}
      {/* 목록에 없는 태그로 들어왔으면(주소를 직접 친 경우) 그것도 보이게 */}
      {activeTag && !tags.some((t) => t.tag === activeTag) ? <option value={activeTag}>{activeTag}</option> : null}
    </select>
  );
}
