import type { Root, RootContent } from "mdast";

/** 표 바로 위 <!-- table-widths: 70, 180, 420 -->. 임의 HTML/CSS 는 허용하지 않는다. */
export function parseTableWidths(value: unknown, count?: number): number[] | null {
  if (typeof value !== "string" || !/^\d+(?:\s*,\s*\d+)*$/.test(value)) return null;
  const widths = value.split(",").map(Number);
  if (widths.length > 64 || (count !== undefined && widths.length !== count) ||
      widths.some((n) => n < 40 || n > 800)) return null;
  return widths;
}

export default function remarkTableWidths() {
  return (tree: Root) => {
    function walk(parent: { children: RootContent[] }) {
      for (let i = 0; i < parent.children.length; i++) {
        const node = parent.children[i];
        const next = parent.children[i + 1];
        if (node.type === "html" && next?.type === "table") {
          const match = /^<!--\s*table-widths:\s*([\d,\s]+)\s*-->$/.exec(node.value.trim());
          const widths = match && parseTableWidths(match[1].trim(), next.children[0]?.children.length);
          if (widths) {
            next.data = { ...next.data, hProperties: { ...next.data?.hProperties, "data-column-widths": widths.join(",") } };
            parent.children.splice(i--, 1);
            continue;
          }
        }
        if ("children" in node) walk(node as { children: RootContent[] });
      }
    }
    walk(tree);
  };
}
