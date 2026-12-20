import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bookAuthors,
  fromNlk,
  fromYes24,
  isCoverUrl,
  nlkAuthors,
  plainText,
  searchBooks,
} from "@/lib/books/lookup";
import { isNlkKey, isYes24Key } from "@/lib/books/lookup-key";

/** YES24 · 국립중앙도서관 출처(MYH-296). 카카오 책 검색이 닫히는 것에 대비 */
describe("YES24 응답", () => {
  const item = {
    itemId: 12345678,
    title: "클린 코드",
    author: "로버트 C. 마틴",
    publisher: "인사이트",
    publishDate: "2013-12-24",
    isbn10: "8966260950",
    isbn13: "9788966260959",
    link: "https://www.yes24.com/product/goods/12345678",
    cover: "https://image.yes24.com/goods/12345678/L",
    contentDetail: {
      bookIntroduction: "<b>나쁜 코드</b>도 돌아간다. &lt;클린 코드&gt; 는 그 너머를 말한다.",
      bookSummary: null,
    },
  };

  it("같은 모양으로 바꾸고 소개의 태그 · 엔티티를 푼다", () => {
    const [book] = fromYes24({ data: { items: [item] } });
    expect(book).toMatchObject({
      title: "클린 코드",
      author: "로버트 C. 마틴",
      publisher: "인사이트",
      isbn: "9788966260959",
      url: "https://www.yes24.com/product/goods/12345678",
      cover: "https://image.yes24.com/goods/12345678/L",
      published: "2013.12.24",
      source: "yes24",
    });
    expect(book.description).toBe("나쁜 코드도 돌아간다. <클린 코드> 는 그 너머를 말한다.");
  });

  it("13자리가 없으면 10자리, 표지가 http 면 https 로, 소개가 없으면 요약 글", () => {
    const [book] = fromYes24({
      data: {
        items: [
          {
            ...item,
            isbn13: "",
            cover: "http://image.yes24.com/goods/1/L",
            contentDetail: { bookIntroduction: null, bookSummary: "요약 글." },
          },
        ],
      },
    });
    expect(book.isbn).toBe("8966260950");
    expect(book.cover).toBe("https://image.yes24.com/goods/1/L");
    expect(book.description).toBe("요약 글.");
  });

  it("지은이에서 옮긴이 · 감수를 뺀다", () => {
    expect(bookAuthors("홍길동 저 / 김철수 역")).toBe("홍길동");
    expect(bookAuthors("가 (지은이), 나 (그림), 다 (옮긴이), 라 (감수)")).toBe("가, 나");
    expect(bookAuthors("로버트 C. 마틴")).toBe("로버트 C. 마틴");
    expect(bookAuthors("")).toBe("");
  });

  it("빈 응답 · 제목 없는 줄은 버린다", () => {
    expect(fromYes24({})).toEqual([]);
    expect(fromYes24({ data: null })).toEqual([]);
    expect(fromYes24({ data: { items: [{ isbn13: "9788966260959" }] } })).toEqual([]);
  });
});

describe("국립중앙도서관 응답", () => {
  const doc = {
    TITLE: "소년이 온다",
    VOL: "",
    AUTHOR: "지은이: 한강",
    PUBLISHER: "창비",
    EA_ISBN: "9788936434120",
    SET_ISBN: "",
    PUBLISH_PREDATE: "20140519",
    TITLE_URL: "http://www.nl.go.kr/seoji/fu/ecip/dbfiles/CIP_FILES_TBL/1234.jpg",
    BOOK_INTRODUCTION: "",
  };

  it("같은 모양으로 바꾸고 날짜 · 표지를 고친다", () => {
    const [book] = fromNlk({ docs: [doc] });
    expect(book).toMatchObject({
      title: "소년이 온다",
      author: "한강",
      publisher: "창비",
      isbn: "9788936434120",
      url: null,
      cover: "https://www.nl.go.kr/seoji/fu/ecip/dbfiles/CIP_FILES_TBL/1234.jpg",
      published: "2014.5.19",
      description: null,
      summary: null,
      source: "nlk",
    });
  });

  it("권 · 세트 ISBN · 소개를 쓴다", () => {
    const [book] = fromNlk({
      docs: [{ ...doc, VOL: "1", EA_ISBN: "", SET_ISBN: "9788936434121", BOOK_INTRODUCTION: "<p>소개 글.</p>" }],
    });
    expect(book.title).toBe("소년이 온다 1");
    expect(book.isbn).toBe("9788936434121");
    expect(book.description).toBe("소개 글.");
  });

  it("지은이에서 역할 이름과 옮긴이를 걷는다", () => {
    expect(nlkAuthors("지은이: 홍길동, 김영희 ; 옮긴이: 김철수")).toBe("홍길동, 김영희");
    expect(nlkAuthors("홍길동 지음")).toBe("홍길동");
    expect(nlkAuthors("")).toBe("");
    expect(nlkAuthors("나루세 마사노부 지음 ;심효섭 옮김")).toBe("나루세 마사노부");
    expect(nlkAuthors("반 버논 지음 ;박현철,전장호 옮김")).toBe("반 버논");
    expect(nlkAuthors("스콧 블라신 지음 ;박주형 편역")).toBe("스콧 블라신");
    expect(nlkAuthors("저자 : 블라드 코노노프;역자 : 김민석;역자 : 오창윤;")).toBe("블라드 코노노프");
    expect(nlkAuthors("한정헌,유해식 지음")).toBe("한정헌, 유해식");
  });

  it("같은 제목의 종이책이 있으면 전자책은 빼고, 종이책을 앞에 둔다", () => {
    const books = fromNlk({
      docs: [
        { TITLE: "첫걸음", EBOOK_YN: "Y", EA_ISBN: "9791100000001" },
        { TITLE: "함수형", EBOOK_YN: "Y", EA_ISBN: "9791100000002" },
        { TITLE: "함수형", EBOOK_YN: "N", EA_ISBN: "9791100000003" },
      ],
    });
    expect(books.map((b) => [b.title, b.isbn])).toEqual([
      ["함수형", "9791100000003"],
      ["첫걸음", "9791100000001"],
    ]);
  });

  it("빈 응답은 빈 목록", () => {
    expect(fromNlk({})).toEqual([]);
  });
});

describe("표지 받을 곳 · 글 다듬기 · 키 모양", () => {
  it("YES24 · 국립중앙도서관 표지는 https 로만", () => {
    expect(isCoverUrl("https://image.yes24.com/goods/1/L")).toBe(true);
    expect(isCoverUrl("https://www.nl.go.kr/seoji/a.jpg")).toBe(true);
    expect(isCoverUrl("http://image.yes24.com/goods/1/L")).toBe(false);
    expect(isCoverUrl("https://evil-nl.go.kr/a.jpg")).toBe(false);
  });

  it("태그 · 엔티티를 걷고 비면 null", () => {
    expect(plainText("가<br/>나 &amp; 다")).toBe("가\n나 & 다");
    expect(plainText("  ")).toBeNull();
  });

  it("YES24 키는 헤더에 넣을 수 있는 글자, 국립중앙도서관 키는 긴 영숫자", () => {
    expect(isYes24Key("abcdef0123456789abcdef")).toBe(true);
    expect(isYes24Key("짧은키")).toBe(false);
    expect(isYes24Key("abcdef0123456789\nX-Evil: 1")).toBe(false);
    expect(isNlkKey("a".repeat(64))).toBe(true);
    expect(isNlkKey("짧은 키")).toBe(false);
  });
});

describe("YES24 · 국립중앙도서관에 묻기", () => {
  afterEach(() => vi.unstubAllGlobals());
  const keys = { kakaoKey: null, yes24Key: "y".repeat(32), nlkKey: "n".repeat(64), calibre: null };

  it("제목은 YES24 itemList(국내 책, 키는 헤더) · seoji title=", async () => {
    const fetch = vi.fn().mockImplementation(async () =>
      Response.json({ success: true, data: { items: [] }, docs: [] }),
    );
    vi.stubGlobal("fetch", fetch);
    await searchBooks("소년이 온다", { ...keys, order: ["yes24", "nlk"] });
    const yes24 = fetch.mock.calls.find(([u]) => String(u).includes("yes24"))!;
    expect(String(yes24[0])).toMatch(/apis\.yes24\.com\/v1\/goods\/itemList\?.*category=BOOK/);
    expect(String(yes24[0])).not.toContain("y".repeat(32));
    expect(yes24[1].headers["X-Api-Key"]).toBe("y".repeat(32));
    expect(String(fetch.mock.calls.find(([u]) => String(u).includes("nl.go.kr"))![0])).toContain("title=");
  });

  it("13자리 ISBN 은 itemDetail · seoji isbn=, 다른 ISBN 줄은 버린다", async () => {
    const fetch = vi.fn().mockImplementation(async (u: URL) =>
      String(u).includes("nl.go.kr")
        ? Response.json({
            docs: [
              { TITLE: "맞는 책", EA_ISBN: "9788936434120" },
              { TITLE: "다른 책", EA_ISBN: "9788936434121" },
            ],
          })
        : Response.json(
            { success: false, message: "없음", data: null, errorCode: "GOODS_002" },
            { status: 404 },
          ),
    );
    vi.stubGlobal("fetch", fetch);
    const books = await searchBooks("978-89-364-3412-0", { ...keys, order: ["yes24", "nlk"] });
    const urls = fetch.mock.calls.map(([u]) => String(u));
    expect(urls.find((u) => u.includes("yes24"))).toMatch(/itemDetail\?searchType=ISBN13&query=9788936434120/);
    expect(urls.find((u) => u.includes("nl.go.kr"))).toContain("isbn=9788936434120");
    expect(books.map((b) => b.title)).toEqual(["맞는 책"]);
  });

  it("키가 틀려 YES24 가 401 을 주면 그 출처만 빈다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (u: URL) =>
        String(u).includes("yes24")
          ? Response.json({ success: false, data: null, errorCode: "AUTH_002" }, { status: 401 })
          : Response.json({ docs: [{ TITLE: "남은 책", EA_ISBN: "9788936434120" }] }),
      ),
    );
    const books = await searchBooks("남은 책", { ...keys, order: ["yes24", "nlk"] });
    expect(books.map((b) => b.source)).toEqual(["nlk"]);
  });

  it("국립중앙도서관이 오류(ERR_CODE)를 주면 그 출처만 빈다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        Response.json({ RESULT: "ERROR", ERR_CODE: "011", ERR_MESSAGE: "유효하지 않은 인증키 값입니다." }),
      ),
    );
    expect(await searchBooks("책", { ...keys, order: ["nlk"] })).toEqual([]);
  });

  it("키가 없으면 묻지 않는다", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await searchBooks("책", { kakaoKey: null, calibre: null, order: ["yes24", "nlk"] });
    expect(fetch).not.toHaveBeenCalled();
  });
});
