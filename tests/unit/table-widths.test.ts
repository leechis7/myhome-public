import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkTableWidths, { parseTableWidths } from "@/lib/posts/table-widths";
const table = "| ID | 설명 |\n| --- | --- |\n| A | 긴 설명 |";
function render(text: string) {
  return renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkTableWidths] }, text));
}
describe("표 열 너비 주석", () => {
  it("내용을 보존하며 바로 다음 표에만 너비를 전달한다", () => {
    const html = render("<!-- table-widths: 80, 420 -->\n\n" + table + "\n\n" + table);
    expect(html.match(/data-column-widths="80,420"/g)).toHaveLength(1);
    expect(html.match(/긴 설명/g)).toHaveLength(2);
    expect(html).not.toContain("table-widths:");
  });
  it("기존 표와 잘못된 너비는 변경하지 않는다", () => {
    expect(render(table)).not.toContain("data-column-widths");
    for (const widths of ["80", "0,420", "80,99999", "80,expression(x)"]) {
      expect(render(`<!-- table-widths: ${widths} -->\n\n${table}`)).not.toContain("data-column-widths");
    }
    expect(parseTableWidths("80,420")).toEqual([80,420]);
  });
});
