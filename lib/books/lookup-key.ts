import { siteConfig } from "@/lib/site/settings";
import type { CalibreAccess } from "@/lib/books/calibre";
import { readSources, type BookSource, type SourceSetting } from "@/lib/books/sources";

/**
 * 카카오 책 검색 키(MYH-231). .env 의 KAKAO_REST_API_KEY 가 먼저, 없으면 관리 ›
 * 설정 › 환경설정 에서 넣은 것(암호화해 DB 에). 둘 다 없으면 null - 책 찾기는
 * Open Library 로 간다. 읽고 쓰는 것은 lib/site/settings.ts 가 한다.
 */

export async function kakaoKey() {
  return (await siteConfig()).kakaoRestKey;
}

/** 키처럼 생겼는가. 카카오 REST API 키는 32자 영숫자다 - 조금 넉넉히 받는다 */
export function isKakaoKey(value: string) {
  return /^[A-Za-z0-9]{20,64}$/.test(value);
}

/** YES24 Open API 키(MYH-296). .env 의 YES24_API_KEY 가 먼저, 없으면 환경설정 */
export async function yes24Key() {
  return (await siteConfig()).yes24ApiKey;
}

/** YES24 키는 헤더(X-Api-Key)로 보낸다. 꼴이 알려지지 않아 헤더에 넣어도 되는 글자만 본다 */
export function isYes24Key(value: string) {
  return /^[A-Za-z0-9_.~+/=-]{16,200}$/.test(value);
}

/** 국립중앙도서관 ISBN 서지정보 API 인증키(MYH-296) */
export async function nlkKey() {
  return (await siteConfig()).nlkCertKey;
}

/** 국립중앙도서관 인증키는 긴 영숫자(16진수 64자)다 - 넉넉히 받는다 */
export function isNlkKey(value: string) {
  return /^[A-Za-z0-9]{16,128}$/.test(value);
}

/** 내 Calibre 서재(MYH-226). 주소 · 아이디 · 비밀번호가 다 있어야 쓴다 */
export async function calibreAccess(): Promise<CalibreAccess | null> {
  const { calibreUrl: url, calibreUser: user, calibrePassword: password } = await siteConfig();
  return url && user && password ? { url, user, password } : null;
}

/** 책 찾기 출처의 순서 · 사용(MYH-226) */
export async function bookSources(): Promise<SourceSetting[]> {
  // .env 의 BOOK_SOURCES 가 먼저(MYH-232)
  return readSources((await siteConfig()).bookSources);
}

/** 책 찾기에 넘길 것 한 묶음: 키 · 계정 · 켠 출처의 차례 */
export async function lookupAccess() {
  const [key, yes24, nlk, calibre, sources] = await Promise.all([
    kakaoKey(),
    yes24Key(),
    nlkKey(),
    calibreAccess(),
    bookSources(),
  ]);
  return {
    kakaoKey: key,
    yes24Key: yes24,
    nlkKey: nlk,
    calibre,
    order: sources.filter((s) => s.on).map((s) => s.source),
  };
}

/** 출처마다 키 · 계정이 갖춰졌나. 없는 출처는 켜 두어도 건너뛴다 */
export function readySources(access: {
  kakaoKey: string | null;
  yes24Key: string | null;
  nlkKey: string | null;
  calibre: CalibreAccess | null;
}): Record<BookSource, boolean> {
  return {
    kakao: Boolean(access.kakaoKey),
    yes24: Boolean(access.yes24Key),
    calibre: Boolean(access.calibre),
    nlk: Boolean(access.nlkKey),
    openlibrary: true,
  };
}
