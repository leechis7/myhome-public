import { saveOutsideAction } from "@/app/admin/settings/actions";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import {
  SETTINGS,
  configSources,
  siteConfig,
  type SettingName,
} from "@/lib/site/settings";
import SubmitButton from "@/components/SubmitButton";
import { MODEL_CHOICES, type ModelSetting } from "@/lib/ai/engines";
import { modelChoices } from "@/lib/ai/model-catalog-store";

const field =
  "w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40";
const primary =
  "rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90";

const notices: Record<string, string> = {
  saved: "저장했습니다.",
  chat: "대화방 번호는 숫자입니다(그룹이면 앞에 - 가 붙습니다).",
  token: "봇 토큰은 「123456789:AA…」 처럼 생겼습니다. @BotFather 가 준 것을 그대로 붙여 넣어 주세요.",
  dashboard: "대시보드 경로는 / 로 시작합니다(예: /grafana/d/myhome/myhome).",
  calibre: "Calibre 서버 주소는 http:// 나 https:// 로 시작합니다.",
  kakao: "카카오 키는 영문 · 숫자 32자 안팎입니다. 「REST API 키」 를 그대로 붙여 넣어 주세요.",
  yes24: "YES24 키는 영문 · 숫자 16자 이상입니다. 예스24 Developers 의 API Keys 에서 받은 것을 그대로 붙여 넣어 주세요.",
  nlk: "국립중앙도서관 인증키는 긴 영문 · 숫자입니다. 받은 키를 그대로 붙여 넣어 주세요.",
  claude: "Claude API 키는 「sk-ant-…」 처럼 생겼습니다. platform.claude.com 에서 받은 것을 그대로 붙여 넣어 주세요.",
  openai: "OpenAI API 키는 「sk-…」 처럼 생겼습니다. platform.openai.com 에서 받은 것을 그대로 붙여 넣어 주세요.",
  model: "모델 이름이 맞지 않습니다. 목록에서 골라 주세요.",
  gemini: "Gemini API 키는 「AIza…」 나 「AQ.…」 처럼 생겼습니다. AI Studio 에서 받은 것을 그대로 붙여 넣어 주세요.",
  indexnow: "IndexNow 열쇠는 영문 · 숫자 · - 로 8~128자입니다(예: openssl rand -hex 16).",
  openclaw: "오픈클로 주소는 http:// 나 https:// 로, 에이전트 이름은 영문 · 숫자 · - · _ 로 적어 주세요.",
};

type Row = {
  name: SettingName;
  label: string;
  hint: string;
  placeholder: string;
  /**
   * 고르는 칸(모델, MYH-289). 목록은 받아온 모델(MYH-300) - 없으면 코드의 목록. 처음 값은
   * 코드의 목록의 첫 것
   */
  model?: ModelSetting;
};

const ROWS: Row[] = [
  {
    name: "telegramBotToken",
    label: "텔레그램 봇 토큰",
    hint: "댓글 · 방명록 알림과 텔레그램 메모가 쓰는 봇. @BotFather 가 준 토큰. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "123456789:AA…",
  },
  {
    name: "telegramChatId",
    label: "텔레그램 대화방 번호",
    hint: "알림을 받을 내 대화방. 이 대화방에서 보낸 글만 메모로 받습니다.",
    placeholder: "123456789",
  },
  {
    name: "umamiWebsiteId",
    label: "umami 사이트 ID",
    hint: "방문 통계. 비우면 추적 스크립트가 나가지 않습니다.",
    placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  },
  {
    name: "googleSiteVerification",
    label: "Search Console 소유 확인",
    hint: "HTML 태그 방식의 content 값.",
    placeholder: "abc123…",
  },
  {
    name: "naverSiteVerification",
    label: "네이버 서치어드바이저 소유 확인",
    hint: "HTML 태그 방식의 content 값.",
    placeholder: "abc123…",
  },
  {
    name: "bingSiteVerification",
    label: "빙 웹마스터 도구 소유 확인",
    hint: "HTML 태그(msvalidate.01) 방식의 content 값. 구글 Search Console 에서 가져오기로 등록했으면 필요 없습니다.",
    placeholder: "ABC123…",
  },
  {
    name: "indexnowKey",
    label: "IndexNow 열쇠",
    hint: "글을 공개하면 빙 · 네이버에 바로 알립니다. 8~128자 영숫자(예: openssl rand -hex 16). 사이트가 /<열쇠>.txt 를 내보냅니다. 비우면 알리지 않습니다.",
    placeholder: "0f3a…",
  },
  {
    name: "geminiApiKey",
    label: "Gemini API 키",
    hint: "보낸 글이 Google(Gemini 무료 등급)로 나갑니다. aistudio.google.com 에서 무료로 받습니다.",
    placeholder: "AIza… / AQ.…",
  },
  {
    name: "geminiModel",
    label: "Gemini 모델",
    hint: "자동이면 가벼운 일은 flash-lite 부터, 받아쓰기는 flash 부터 쓰고, 한도를 넘거나 붐비면 다른 모델로 넘어갑니다.",
    placeholder: "",
    model: "geminiModel",
  },
  {
    name: "anthropicApiKey",
    label: "Claude API 키",
    hint: "보낸 글이 Anthropic(유료 API)으로 나갑니다. platform.claude.com 에서 받습니다. 소리는 받지 않아 받아쓰기에는 쓰지 않습니다. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "sk-ant-…",
  },
  {
    name: "claudeModel",
    label: "Claude 모델",
    hint: "회의록 · 대본 다듬기처럼 긴 글에는 Sonnet 이 낫고, 짧은 분류에는 Haiku 로 충분합니다. 가격은 100만 토큰당이며, 내 공간 › AI › 사용량 탭에서 어림 비용을 봅니다. 목록은 하루에 한 번 회사에서 새로 받고, 「연결 확인」 을 누르면 바로 받습니다. 단가를 모르는 새 모델은 「비용 추정 불가」 로 보입니다.",
    placeholder: "",
    model: "claudeModel",
  },
  {
    name: "openaiApiKey",
    label: "OpenAI API 키",
    hint: "글 엔진과 받아쓰기에 씁니다. 보낸 글 · 소리가 OpenAI(유료 API)로 나갑니다. platform.openai.com 에서 받습니다. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "sk-…",
  },
  {
    name: "openaiModel",
    label: "OpenAI 글 모델",
    hint: "요약 · 회의록 · 다듬기처럼 글을 다루는 일에 씁니다. 가격은 100만 토큰당이며, 내 공간 › AI › 사용량 탭에서 어림 비용을 봅니다. 목록은 하루에 한 번 회사에서 새로 받고, 「연결 확인」 을 누르면 바로 받습니다. 단가를 모르는 새 모델은 「비용 추정 불가」 로 보입니다.",
    placeholder: "",
    model: "openaiModel",
  },
  {
    name: "openaiListenModel",
    label: "OpenAI 받아쓰기 모델",
    hint: "용어집을 낱말 목록(keywords)으로 넘기는 것은 gpt-transcribe 뿐입니다. 한 번에 25MB(우리 녹음으로 13분쯤)까지 받습니다. 목록은 하루에 한 번 회사에서 새로 받고, 「연결 확인」 을 누르면 바로 받습니다. 단가를 모르는 새 모델은 「비용 추정 불가」 로 보입니다.",
    placeholder: "",
    model: "openaiListenModel",
  },
  {
    name: "openclawUrl",
    label: "오픈클로 게이트웨이 주소",
    hint: "같은 서버의 컨테이너에서는 http://host.docker.internal:18789. 게이트웨이의 OpenAI 호환 주소(chatCompletions)를 켜 두어야 합니다. 보낸 글은 오픈클로가 쓰는 모델(OpenAI 등)로 나갑니다.",
    placeholder: "http://host.docker.internal:18789",
  },
  {
    name: "openclawToken",
    label: "오픈클로 게이트웨이 토큰",
    hint: "게이트웨이 전체를 쥐는 열쇠입니다. 서버에서만 쓰고 브라우저로 보내지 않습니다. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "…",
  },
  {
    name: "openclawAgent",
    label: "작은 일 에이전트",
    hint: "책 소개 요약 · 할 일 · 메모 분류에 부를 에이전트. 도구를 모두 끈 전용 에이전트를 권합니다. 비우면 homepage.",
    placeholder: "homepage",
  },
  {
    name: "openclawChatAgent",
    label: "대화창 에이전트",
    hint: "떠 있는 「+」 창의 AI 탭이 부를 에이전트. 평소 대화하는 에이전트를 쓰면 같은 말투 · 기억으로 답합니다(도구도 그대로 씁니다). 비우면 main.",
    placeholder: "main",
  },
  {
    name: "kakaoRestKey",
    label: "카카오 REST API 키",
    hint: "카카오 책 검색. developers.kakao.com → 내 애플리케이션 → 앱 키 → REST API 키. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "REST API 키",
  },
  {
    name: "yes24ApiKey",
    label: "YES24 API 키",
    hint: "YES24 Open API 책 검색. developers.yes24.com 에 YES24 계정으로 로그인해 키를 받습니다(무료, 계정당 하나). 결과에는 YES24 출처와 상품 링크가 붙습니다. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "API 키",
  },
  {
    name: "nlkCertKey",
    label: "국립중앙도서관 인증키",
    hint: "ISBN 서지정보 API(서지정보유통지원시스템). www.nl.go.kr 의 Open API 에서 인증키를 신청합니다. 국내 책을 ISBN · 제목으로 찾습니다. 암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "인증키",
  },
  {
    name: "calibreUrl",
    label: "Calibre 서버 주소",
    hint: "Calibre 콘텐츠 서버(calibre-server). 책 찾기가 내 서재에서도 찾아 소개 · 표지 · ISBN 을 가져옵니다(원서도).",
    placeholder: "https://books.example.com",
  },
  {
    name: "calibreUser",
    label: "Calibre 아이디",
    hint: "앱 전용 읽기 계정을 권합니다.",
    placeholder: "myhome",
  },
  {
    name: "calibrePassword",
    label: "Calibre 비밀번호",
    hint: "암호화해서 두고 다시 보여 주지 않습니다.",
    placeholder: "",
  },
  {
    name: "monitoringDashboard",
    label: "감시 대시보드 경로",
    hint: "관리 › 감시 에 끼울 Grafana 대시보드. 비우면 메뉴에서 빠집니다.",
    placeholder: "/grafana/d/myhome/myhome",
  },
];

/**
 * 환경설정의 값 칸들(MYH-232). 서비스 칸(텔레그램 · 검색 등록 …)마다 자기 것만
 * 보여 주고 따로 저장한다 - 한 서비스를 고칠 때 다른 것을 건드리지 않게.
 * .env 에 값이 있는 칸은 그것이 먼저라 잠가 두고 어디서 오는지만 알린다.
 */
export default async function ConfigFields({
  names,
  anchor,
  label,
  notice,
}: {
  names: SettingName[];
  /** 저장한 뒤 돌아올 서비스 칸(#telegram …). 알림도 이 칸에만 뜬다 */
  anchor: string;
  /** 폼 · 저장 단추 이름. 「텔레그램」 → 「텔레그램 저장」 */
  label: string;
  notice?: string;
}) {
  const [sources, config] = await Promise.all([configSources(), siteConfig()]);
  const choices = names.some((n) => Object.hasOwn(MODEL_CHOICES, n))
    ? await modelChoices({
        geminiModel: config.geminiModel,
        claudeModel: config.claudeModel,
        openaiModel: config.openaiModel,
        openaiListenModel: config.openaiListenModel,
      })
    : null;
  const canEncrypt = hasSecretKey();
  const message = notice ? notices[notice] : undefined;
  const rows = ROWS.filter((r) => names.includes(r.name));
  // .env 에서 다 오면 고칠 것이 없다 - 저장 단추를 두지 않는다
  const editable = rows.some((r) => sources[r.name] !== "env");
  return (
    <div>
      {message ? (
        <p role="status" className="mb-3 text-sm text-foreground/80">
          {message}
        </p>
      ) : null}
      <form action={saveOutsideAction} aria-label={label} className="space-y-4">
        <input type="hidden" name="anchor" value={anchor} />
        {rows.map((row) => {
          const source = sources[row.name];
          const secret = SETTINGS[row.name].kind === "secret";
          const env = SETTINGS[row.name].env;
          return (
            <div key={row.name}>
              <label htmlFor={`out-${row.name}`} className="text-sm font-medium">
                {row.label}
              </label>
              <p className="mt-0.5 text-xs text-muted">{row.hint}</p>
              {source === "env" ? (
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                  ● .env 의 {env} 를 씁니다
                </p>
              ) : secret && !canEncrypt ? (
                <p className="mt-1 text-xs text-muted">
                  암호화 열쇠(SECRETS_KEY)가 없어 화면에서 넣을 수 없습니다. .env 의 {env} 에
                  넣으세요.
                </p>
              ) : secret ? (
                <>
                  <input
                    id={`out-${row.name}`}
                    name={row.name}
                    type="password"
                    // 브라우저가 저장한 로그인 비밀번호를 채워 넣지 않게. 크롬은 off 를 무시하고
                    // 채운다 - 그러면 저장할 때 비밀번호가 키로 가서 꼴 검사에 걸리고 같은 폼의
                    // 다른 칸(모델)도 저장되지 않았다(MYH-289)
                    autoComplete="new-password"
                    data-1p-ignore
                    data-lpignore="true"
                    placeholder={source === "db" ? "● 설정됨 · 바꾸려면 새로 넣기" : row.placeholder}
                    className={`${field} mt-1 font-mono`}
                  />
                  {source === "db" ? (
                    <label className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                      <input type="checkbox" name={`clear-${row.name}`} value="1" />
                      지우기
                    </label>
                  ) : null}
                </>
              ) : row.model && choices ? (
                <select
                  // 저장하면 폼이 처음 값으로 되돌아간다(React 19 의 폼 액션). 고른 값이 바뀌면
                  // 새로 그려 저장한 값을 보이게 한다(MYH-289)
                  key={config[row.name] ?? ""}
                  id={`out-${row.name}`}
                  name={row.name}
                  defaultValue={source === "db" ? (config[row.name] ?? "") : MODEL_CHOICES[row.model][0].id}
                  className={`${field} mt-1`}
                >
                  {choices[row.model].map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`out-${row.name}`}
                  name={row.name}
                  defaultValue={source === "db" ? (config[row.name] ?? "") : ""}
                  placeholder={row.placeholder}
                  className={`${field} mt-1 font-mono`}
                />
              )}
            </div>
          );
        })}
        {/* 「저장」 만 쓰면 위 사이트 정보의 단추와 이름이 겹친다 */}
        {editable ? (
          <SubmitButton className={primary}>
            {label} 저장
          </SubmitButton>
        ) : null}
      </form>
    </div>
  );
}
