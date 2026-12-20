import { CALIBRE_COVER, calibreCover, searchCalibre, type CalibreAccess } from "@/lib/books/calibre";
import { BOOK_SOURCES, type BookSource } from "@/lib/books/sources";

/**
 * 책 찾기(MYH-226). 관리 › 책 에서 제목이나 ISBN 을 넣으면 후보를 보이고,
 * 고르면 제목 · 지은이 · 링크 · 표지를 채운다.
 *
 * 찾는 곳은 카카오 → YES24 → 내 Calibre 서재(lib/books/calibre.ts) → 국립중앙도서관 →
 * Open Library 차례다(환경설정에서 바꾼다).
 *   - 카카오 키가 있으면 카카오 책 검색. 한국 책이 잘 나온다. 키는 .env 의
 *     KAKAO_REST_API_KEY 나 관리 › 설정 › 환경설정(lib/books/lookup-key.ts, MYH-231).
 *     Daum 검색 API 가 2027-04 에 닫힌다고 해서 YES24 · 국립중앙도서관을 더했다(MYH-296).
 *     알라딘 Open API 는 2026-10-30 에 이미 끝났다.
 *   - YES24 Open API(키). 한국 책 · 표지 · 소개가 잘 나온다. 결과에 YES24 출처와
 *     상품 링크를 보인다(약관) - 목록의 「YES24」 딱지와 url.
 *   - 국립중앙도서관 ISBN 서지정보(seoji). 국내에서 ISBN 을 받은 책이면 다 있다.
 *     소개 · 표지는 없는 책이 많다.
 *   - Open Library. 열쇠가 필요 없지만 한국 책이 적다.
 * Google Books 도 열쇠 없이 쓰려 했으나 열쇠 없는 하루 한도가 0 이다.
 *
 * 표지는 서버가 받아 올린 그림(uploads)으로 저장한다. 밖의 주소를 그대로
 * 걸지 않는다. 받는 곳은 아래 COVER_HOSTS 로만 - 폼이 보낸 아무 주소나
 * 서버가 대신 열어 주지 않게 한다.
 */

export type FoundBook = {
  title: string;
  author: string;
  publisher: string | null;
  isbn: string | null;
  /** 책 소개 화면(카카오 · YES24 · Open Library) */
  url: string | null;
  /** 표지 그림 주소. 저장할 때 서버가 받는다 */
  cover: string | null;
  /** 한두 줄 소개 밑그림. 카카오의 책 소개 앞부분(Open Library 는 없다) */
  summary: string | null;
  /** 받은 책 소개 그대로. 고를 때 Gemini 로 요약한다(MYH-233) */
  description: string | null;
  /** 출판일. 「2015.6.1」 · 「2015.6」 · 「2015」 처럼 아는 만큼 */
  published: string | null;
  /** 어디서 찾았나 */
  source: BookSource;
  /** 같은 ISBN 을 합친 줄이면 그 출처들(맨 앞이 source). 목록에 딱지로 보인다 */
  sources?: BookSource[];
};

/** 표지를 받아도 되는 곳. 정확히 같거나 그 아래 이름 */
const COVER_HOSTS = [
  "search1.kakaocdn.net",
  "t1.daumcdn.net",
  "image.yes24.com",
  "nl.go.kr",
  "covers.openlibrary.org",
  // Open Library 표지는 archive.org 로 넘겨준다
  "archive.org",
];

export function isCoverUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.username === "" &&
    url.port === "" &&
    COVER_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))
  );
}

/** 숫자(과 끝의 X)만 남겨 10 · 13자리면 ISBN 으로 본다 */
export function asIsbn(query: string) {
  const digits = query.replace(/[\s-]/g, "").toUpperCase();
  return /^(\d{9}[\dX]|\d{13})$/.test(digits) ? digits : null;
}

/**
 * 출판일을 「2015.6.1」 꼴로. ISO 날짜(2015-06-01T…) · 해(2015)를 받는다.
 * Calibre 는 모를 때 0101-01-01 을 주므로 그런 것은 버린다.
 */
export function publishedLabel(value?: string | number | null) {
  if (value === null || value === undefined || value === "") return null;
  const m = String(value).match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!m) return null;
  const year = Number(m[1]);
  if (year < 1400 || year > 2100) return null;
  const month = m[2] ? Number(m[2]) : null;
  const day = m[3] ? Number(m[3]) : null;
  return [year, month, day].filter((n) => n).join(".");
}

type KakaoDoc = {
  title?: string;
  authors?: string[];
  publisher?: string;
  isbn?: string;
  url?: string;
  thumbnail?: string;
  /** 책 소개. 출판사 글의 앞부분이 잘려 온다 */
  contents?: string;
  /** 출판일(ISO 날짜) */
  datetime?: string;
};

/** 한두 줄 소개는 이보다 길 까닭이 없다 */
const SUMMARY_MAX = 120;

/**
 * 책 소개 앞부분을 한두 줄로 줄인다. 문장 끝(. ! ? 。 · 「다.」)에서 끊되
 * SUMMARY_MAX 를 넘지 않게. 끊을 자리가 없으면 낱말 사이에서 자르고 … 를 붙인다.
 * AI 로 요약하지 않는다 - 출판사가 쓴 첫 문장들이 대개 그 책의 한 줄이다.
 */
export function summarize(text?: string | null) {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.length <= SUMMARY_MAX && /[.!?。]$/.test(t)) return t;
  const ends = [...t.matchAll(/[.!?。](?=\s|$)/g)].map((m) => m.index + 1);
  const cut = ends.filter((i) => i <= SUMMARY_MAX).pop();
  if (cut && cut >= 20) return t.slice(0, cut);
  const head = t.slice(0, SUMMARY_MAX);
  const space = head.lastIndexOf(" ");
  return `${(space > 40 ? head.slice(0, space) : head).replace(/[,·\s]+$/, "")}…`;
}

/**
 * 카카오 응답. ISBN 은 "10자리 13자리" 로 붙어 온다 - 13자리를 쓴다.
 * 표지는 작은 썸네일(120px) 주소 안에 원본 주소(fname)가 들어 있어 그것을 쓴다.
 */
export function fromKakao(json: { documents?: KakaoDoc[] }): FoundBook[] {
  return (json.documents ?? [])
    .filter((d) => d.title)
    .map((d) => {
      const isbns = (d.isbn ?? "").split(/\s+/).filter(Boolean);
      return {
        title: d.title!.trim(),
        author: (d.authors ?? []).join(", "),
        publisher: d.publisher?.trim() || null,
        isbn: isbns.find((i) => i.length === 13) ?? isbns[0] ?? null,
        url: d.url || null,
        cover: kakaoCover(d.thumbnail),
        summary: summarize(d.contents),
        description: d.contents?.trim() || null,
        published: publishedLabel(d.datetime),
        source: "kakao" as const,
      };
    });
}

function kakaoCover(thumbnail?: string) {
  if (!thumbnail) return null;
  try {
    const original = new URL(thumbnail).searchParams.get("fname");
    if (original) {
      const https = original.replace(/^http:/, "https:");
      if (isCoverUrl(https)) return https;
    }
  } catch {
    return null;
  }
  return isCoverUrl(thumbnail) ? thumbnail : null;
}

type OpenLibraryDoc = {
  first_publish_year?: number;
  title?: string;
  author_name?: string[];
  publisher?: string[];
  isbn?: string[];
  key?: string;
  cover_i?: number;
};

export function fromOpenLibrary(json: { docs?: OpenLibraryDoc[] }): FoundBook[] {
  return (json.docs ?? [])
    .filter((d) => d.title)
    .map((d) => ({
      title: d.title!.trim(),
      author: (d.author_name ?? []).join(", "),
      publisher: d.publisher?.[0] ?? null,
      isbn: d.isbn?.find((i) => i.length === 13) ?? d.isbn?.[0] ?? null,
      url: d.key ? `https://openlibrary.org${d.key}` : null,
      cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
      summary: null,
      description: null,
      published: publishedLabel(d.first_publish_year),
      source: "openlibrary" as const,
    }));
}

type Yes24Item = {
  title?: string;
  author?: string;
  publisher?: string;
  publishDate?: string;
  isbn10?: string;
  isbn13?: string;
  link?: string;
  cover?: string;
  adultYn?: string;
  contentDetail?: { bookIntroduction?: string | null; bookSummary?: string | null } | null;
};

/** YES24 · 국립중앙도서관 글에 섞여 오는 HTML 엔티티 · 태그를 걷는다 */
export function plainText(value?: string | null) {
  const text = (value ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(lt|gt|quot|apos|#39|amp|nbsp);/g, (_, e: string) =>
      ({ lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", amp: "&", nbsp: " " })[e] ?? "",
    )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

/** 지은이에서 옮긴이 · 감수 같은 역할은 뺀다 */
const NOT_AUTHOR = /옮긴이|번역|역자|^역$|감수|해설|엮은이|편집|기획/;

/**
 * YES24 의 지은이는 글 하나다. 「홍길동 저 / 김철수 역」 · 「홍길동 (지은이), 김철수 (옮긴이)」
 * 같은 꼴이 섞여 올 수 있어 역할을 걷고 이름만 남긴다 - 카카오의 authors 와 같은 모양으로.
 */
export function bookAuthors(value?: string | null) {
  const parts = (value ?? "")
    .split(/\s*[,/]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const names: string[] = [];
  for (const part of parts) {
    const paren = part.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    const tail = part.match(/^(.*?)\s+(저|역|글|그림|편|엮음|감수|지음|옮김|공저|외)$/);
    const name = (paren?.[1] ?? tail?.[1] ?? part).trim();
    const role = paren?.[2] ?? tail?.[2] ?? "";
    if (NOT_AUTHOR.test(role) || role === "옮김") continue;
    if (name && !names.includes(name)) names.push(name);
  }
  return names.join(", ") || parts.join(", ");
}

/** http 로 오는 표지를 https 로 올리고, 받아도 되는 곳일 때만 쓴다 */
function safeCover(address?: string | null) {
  if (!address) return null;
  const https = address.trim().replace(/^http:/, "https:");
  return isCoverUrl(https) ? https : null;
}

/** YES24 응답(data.items). 책 소개는 contentDetail 에 온다 */
export function fromYes24(json: { data?: { items?: Yes24Item[] } | null }): FoundBook[] {
  return (json.data?.items ?? [])
    .filter((d) => d.title?.trim())
    .map((d) => {
      const description =
        plainText(d.contentDetail?.bookIntroduction) ?? plainText(d.contentDetail?.bookSummary);
      return {
        title: plainText(d.title)!,
        author: bookAuthors(d.author),
        publisher: plainText(d.publisher),
        isbn: asIsbn(d.isbn13 ?? "") ?? asIsbn(d.isbn10 ?? ""),
        url: d.link ? d.link.replace(/^http:/, "https:") : null,
        cover: safeCover(d.cover),
        summary: summarize(description),
        description,
        published: publishedLabel(d.publishDate),
        source: "yes24" as const,
      };
    });
}

type NlkDoc = {
  TITLE?: string;
  VOL?: string;
  AUTHOR?: string;
  PUBLISHER?: string;
  EA_ISBN?: string;
  SET_ISBN?: string;
  PUBLISH_PREDATE?: string;
  TITLE_URL?: string;
  BOOK_INTRODUCTION?: string;
  BOOK_SUMMARY?: string;
  EBOOK_YN?: string;
};

/** 「20210315」 · 「202103」 를 publishedLabel 이 읽는 꼴로 */
function nlkDate(value?: string) {
  const d = (value ?? "").replace(/\D/g, "");
  if (d.length >= 8) return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  if (d.length === 6) return `${d.slice(0, 4)}-${d.slice(4, 6)}`;
  return d.length === 4 ? d : null;
}

/**
 * 국립중앙도서관 ISBN 서지정보 응답. 줄은 docs 에 온다. 지은이는 「지은이: 홍길동 ;
 * 옮긴이: 김철수」 처럼 오기도 해서 사람 이름만 남긴다. 소개는 있는 책만.
 */
export function fromNlk(json: { docs?: NlkDoc[] }): FoundBook[] {
  const docs = (json.docs ?? []).filter((d) => d.TITLE?.trim());
  // 같은 책이 종이책 · 전자책으로 따로 온다. 종이책이 있으면 전자책은 빼고, 종이책을 앞에
  const paper = new Set(docs.filter((d) => d.EBOOK_YN !== "Y").map((d) => d.TITLE!.trim()));
  return docs
    .filter((d) => d.EBOOK_YN !== "Y" || !paper.has(d.TITLE!.trim()))
    .sort((a, b) => Number(a.EBOOK_YN === "Y") - Number(b.EBOOK_YN === "Y"))
    .map((d) => {
      const description = plainText(d.BOOK_INTRODUCTION) ?? plainText(d.BOOK_SUMMARY);
      const title = [d.TITLE!.trim(), d.VOL?.trim()].filter(Boolean).join(" ");
      return {
        title,
        author: nlkAuthors(d.AUTHOR),
        publisher: d.PUBLISHER?.trim() || null,
        isbn: asIsbn(d.EA_ISBN ?? "") ?? asIsbn(d.SET_ISBN ?? ""),
        url: null,
        cover: safeCover(d.TITLE_URL),
        summary: summarize(description),
        description,
        published: publishedLabel(nlkDate(d.PUBLISH_PREDATE)),
        source: "nlk" as const,
      };
    });
}

/** 지은이가 아닌 역할. 「편역」 · 「옮김」 처럼 뒤에 붙는 꼴도 함께 */
const NLK_NOT_AUTHOR = /옮긴이|옮김|번역|역자|^역$|편역|감수|해설|엮은이|엮음|^편$|그림/;

/**
 * 국립중앙도서관 지은이 표기를 이름만 남긴다. 세 꼴이 섞여 온다:
 * 「지은이: 홍길동 ; 옮긴이: 김철수」 · 「저자 : 홍길동;역자 : 김철수;」 ·
 * 「홍길동 지음 ;김철수, 이영희 옮김」 → 모두 「홍길동」
 */
export function nlkAuthors(value?: string | null) {
  const text = (value ?? "").trim();
  if (!text) return "";
  const groups = text.split(/\s*[;／]\s*/).filter(Boolean);
  const names: string[] = [];
  for (const group of groups) {
    const prefix = group.match(/^([^:]+):\s*(.*)$/);
    let role = prefix ? prefix[1].trim() : "";
    let body = prefix ? prefix[2] : group;
    const suffix = body.match(/^(.*?)\s+(지음|저|글|공저|외|옮김|역|편역|번역|감수|엮음|편|그림)$/);
    if (suffix) {
      body = suffix[1];
      role ||= suffix[2];
    }
    if (NLK_NOT_AUTHOR.test(role) && names.length) continue;
    for (const name of body.split(/\s*,\s*/)) {
      const n = name.trim();
      if (n && !names.includes(n)) names.push(n);
    }
  }
  return names.join(", ");
}

const LIMIT = 6;

/** 찾는 곳 이름. 화면에 작게 적는다 */
export function lookupSource(order: BookSource[]) {
  return order.map((s) => BOOK_SOURCES[s].label).join(" · ") || "(쓰는 출처 없음)";
}

/**
 * 찾는다. 기본은 제목에서만(ISBN 이면 ISBN), wide 면 지은이 · 내용까지.
 * 차례와 쓸 출처는 환경설정 › 책 찾기(order, lib/books/sources.ts) -
 * 처음 값은 카카오 → 내 서재 → Open Library. 키 · 계정이 없는 출처는 건너뛴다.
 * 한쪽이 실패해도 다른 쪽은 보인다. 같은 ISBN 은 한 줄로 합친다 - 위의 출처의
 * 것을 두고, 빈 지은이 · 소개 · 표지는 뒤의 것(서재의 원서 소개 같은)으로 채운다.
 */
export async function searchBooks(
  query: string,
  {
    kakaoKey: key,
    yes24Key,
    nlkKey,
    calibre,
    order,
    wide = false,
  }: {
    kakaoKey: string | null;
    yes24Key?: string | null;
    nlkKey?: string | null;
    calibre: CalibreAccess | null;
    order: BookSource[];
    /** 지은이 · 내용까지 넓게. 기본은 제목에서만(ISBN 이면 ISBN 으로) */
    wide?: boolean;
  },
): Promise<FoundBook[]> {
  const q = query.trim();
  if (!q) return [];
  const isbn = asIsbn(q);
  const ask: Record<BookSource, () => Promise<FoundBook[]>> = {
    kakao: () => (key ? searchKakao(q, isbn, key, wide) : Promise.resolve([])),
    yes24: () => (yes24Key ? searchYes24(q, isbn, yes24Key) : Promise.resolve([])),
    nlk: () => (nlkKey ? searchNlk(q, isbn, nlkKey) : Promise.resolve([])),
    calibre: () => (calibre ? searchCalibre(calibre, q, isbn, LIMIT, wide) : Promise.resolve([])),
    openlibrary: () => searchOpenLibrary(q, isbn, wide),
  };
  const lists = await Promise.all(order.map((source) => ask[source]().catch(() => [])));
  return mergeFound(lists.flat()).slice(0, MAX_FOUND);
}

/** 찾은 책을 모두 합쳐 이 이상은 보이지 않는다 */
const MAX_FOUND = 12;

/** 같은 ISBN 을 한 줄로. 앞의 것을 두고 빈 칸(지은이 · 소개 · 표지 …)만 뒤의 것으로 채운다 */
export function mergeFound(books: FoundBook[]) {
  const out: FoundBook[] = [];
  const byIsbn = new Map<string, FoundBook>();
  for (const book of books) {
    const same = book.isbn ? byIsbn.get(book.isbn) : undefined;
    if (!same) {
      out.push(book);
      if (book.isbn) byIsbn.set(book.isbn, book);
      continue;
    }
    // 카카오의 원서 줄은 지은이 · 출판사가 비어 오기도 한다(「The Mythical Man-Month」)
    if (!same.author) same.author = book.author;
    same.description ??= book.description;
    same.summary ??= book.summary;
    same.cover ??= book.cover;
    same.publisher ??= book.publisher;
    same.published ??= book.published;
    same.sources = [...new Set([...(same.sources ?? [same.source]), book.source])];
  }
  return out;
}

async function searchKakao(q: string, isbn: string | null, key: string, wide: boolean) {
  const url = new URL("https://dapi.kakao.com/v3/search/book");
  url.searchParams.set("query", isbn ?? q);
  url.searchParams.set("size", String(LIMIT));
  // 기본은 제목에서만. 넓게면 target 을 두지 않는다(카카오가 제목 · 지은이 · 출판사를 다 본다)
  if (isbn) url.searchParams.set("target", "isbn");
  else if (!wide) url.searchParams.set("target", "title");
  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${key}` },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`카카오 책 검색 ${res.status}`);
  return fromKakao(await res.json());
}

/** YES24 가 「없음」 으로 주는 것(404). 실패가 아니라 빈 결과다 */
const YES24_NONE = new Set(["SEARCH_001", "GOODS_001", "GOODS_002"]);

/**
 * YES24 Open API. 13자리 ISBN 이면 itemDetail, 아니면 itemList(국내 책만).
 * 제목 · 지은이를 가르는 칸이 없어 넓게와 같다. 키는 X-Api-Key 헤더로.
 */
async function searchYes24(q: string, isbn: string | null, key: string) {
  const byIsbn = isbn?.length === 13;
  const url = new URL(`https://apis.yes24.com/v1/goods/${byIsbn ? "itemDetail" : "itemList"}`);
  if (byIsbn) {
    url.searchParams.set("searchType", "ISBN13");
    url.searchParams.set("query", isbn!);
  } else {
    url.searchParams.set("query", isbn ?? q);
    url.searchParams.set("category", "BOOK");
    url.searchParams.set("page", "1");
    url.searchParams.set("pageSize", String(LIMIT));
  }
  const res = await fetch(url, {
    headers: { "X-Api-Key": key, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.success === false) {
    if (YES24_NONE.has(json?.errorCode)) return [];
    throw new Error(`YES24 ${json?.errorCode ?? res.status}`);
  }
  return fromYes24(json ?? {});
}

/**
 * 국립중앙도서관 ISBN 서지정보(seoji). ISBN 이면 isbn=, 아니면 title=.
 * 지은이로 찾는 넓게는 없다 - 제목에서만 찾는다.
 */
async function searchNlk(q: string, isbn: string | null, key: string) {
  const url = new URL("https://www.nl.go.kr/seoji/SearchApi.do");
  url.searchParams.set("cert_key", key);
  url.searchParams.set("result_style", "json");
  url.searchParams.set("page_no", "1");
  url.searchParams.set("page_size", String(LIMIT));
  url.searchParams.set(isbn ? "isbn" : "title", isbn ?? q);
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error(`국립중앙도서관 ${res.status}`);
  const json = await res.json();
  if (json?.ERR_CODE || json?.RESULT?.CODE) throw new Error(`국립중앙도서관 ${json.ERR_CODE ?? json.RESULT.CODE}`);
  const books = fromNlk(json);
  // isbn= 은 앞부분 일치라 다른 책이 섞일 수 있다
  return isbn && isbn.length === 13 ? books.filter((b) => b.isbn === isbn) : books;
}

async function searchOpenLibrary(q: string, isbn: string | null, wide: boolean) {
  const url = new URL("https://openlibrary.org/search.json");
  if (isbn) url.searchParams.set("isbn", isbn);
  else url.searchParams.set(wide ? "q" : "title", q);
  url.searchParams.set("limit", String(LIMIT));
  url.searchParams.set("fields", "title,author_name,publisher,isbn,key,cover_i,first_publish_year");
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  const books = fromOpenLibrary(await res.json());
  // 판이 여럿인 책은 엉뚱한 판의 ISBN 이 앞에 온다. 찾은 ISBN 을 쓴다
  return isbn ? books.map((b) => ({ ...b, isbn })) : books;
}

/** 표지는 이보다 클 까닭이 없다 */
const MAX_COVER_BYTES = 5 * 1024 * 1024;

/**
 * 찾은 표지를 받는다. 넘겨주기(redirect)도 한 번씩 따라가되 매번 받아도 되는
 * 곳인지 다시 본다. 그림이 아니거나 너무 크면 null.
 */
export async function fetchCover(
  address: string,
  calibre: CalibreAccess | null = null,
): Promise<File | null> {
  // 내 Calibre 서재의 표지는 로그인해서 받는다
  const mine = address.match(CALIBRE_COVER);
  if (mine) return calibre ? calibreCover(calibre, mine[1], MAX_COVER_BYTES) : null;
  let current = address;
  for (let hop = 0; hop < 4; hop++) {
    if (!isCoverUrl(current)) return null;
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      current = new URL(next, current).toString();
      continue;
    }
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!type.startsWith("image/")) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_COVER_BYTES) return null;
    return new File([bytes], "cover", { type });
  }
  return null;
}
