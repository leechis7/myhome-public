import SubmitButton from "@/components/SubmitButton";
import TagSelect from "@/components/blog/TagSelect";

type Tag = { tag: string; count: number };

/** 검색창과 태그 고르기(MYH-290). 상태는 전부 주소(쿼리스트링)에 담는다. */
export default function BlogFilters({
  tags,
  activeTag,
  q,
}: {
  tags: Tag[];
  activeTag?: string;
  q?: string;
}) {
  return (
    <form action="/blog" className="mb-10 flex gap-2">
      <input
        type="search"
        name="q"
        defaultValue={q ?? ""}
        placeholder="제목·본문 검색"
        aria-label="글 검색"
        className="w-full min-w-0 rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40"
      />
      {tags.length > 0 || activeTag ? (
        <TagSelect key={activeTag ?? ""} tags={tags} activeTag={activeTag} />
      ) : null}
      <SubmitButton
        className="shrink-0 rounded-lg border border-border px-4 py-2 text-sm transition-colors hover:bg-foreground/5"
      >
        검색
      </SubmitButton>
    </form>
  );
}
