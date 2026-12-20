import { saveMeetingAiAction } from "@/app/admin/settings/actions";
import { readWakeWords } from "@/lib/ai/meeting-summary";
import { envSetting, meetingAiOn, meetingPolishOn, meetingKeepAudioOn, storedSetting } from "@/lib/site/settings";
import SubmitButton from "@/components/SubmitButton";

const primary =
  "rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90";

/**
 * 회의 받아쓰기(MYH-265). 켜면 내 공간 › 회의 에서 녹음을 30초씩 받아쓰기 엔진으로 보내
 * 받아쓴다. 참석자의 목소리가 나가므로 처음 끔. 회의 중 비서를 부르는 호출어
 * (MYH-267) · 받아쓰기 용어집(MYH-287)도 여기서 정한다. .env 의 MEETING_AI ·
 * MEETING_WAKE_WORDS · MEETING_GLOSSARY 가 먼저다.
 */
export default async function MeetingAiSettings({ notice }: { notice?: string }) {
  const on = await meetingAiOn();
  const env = envSetting("meetingAi");
  const wakeEnv = envSetting("meetingWakeWords");
  const wake = (await storedSetting("meetingWakeWords")) ?? "";
  const words = readWakeWords(wakeEnv ?? wake);
  const glossaryEnv = envSetting("meetingGlossary");
  const relisten = await meetingKeepAudioOn();
  const relistenEnv = envSetting("meetingRelisten");
  const polish = await meetingPolishOn();
  const polishEnv = envSetting("meetingPolish");
  const glossary = (await storedSetting("meetingGlossary")) ?? "";
  return (
    <div id="meeting-ai" className="scroll-mt-24">
      <h4 className="text-base font-semibold">회의 받아쓰기</h4>
      <p className="mt-1 text-xs text-muted">
        켜면 내 공간 › 회의 에서 녹음하며 30초씩 받아씁니다. 받아쓰기는 위 「받아쓰기 엔진과 차례」 의
        엔진이 해서 참석자의 목소리가 그 회사(Google · OpenAI)로 나갑니다. 아래 「녹음 파일 남기기」 를 켜지
        않으면 소리는 남기지 않고 받아쓴 글만 암호화해 둡니다. 녹음한다는 것을 참석자에게 알려 주세요.
      </p>
      {notice === "saved" ? (
        <p role="status" className="mt-2 text-sm text-foreground/80">
          저장했습니다.
        </p>
      ) : null}
      {env ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
          ● .env 의 MEETING_AI 를 씁니다 ({on ? "켬" : "끔"})
        </p>
      ) : null}
      {wakeEnv ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
          ● .env 의 MEETING_WAKE_WORDS 를 씁니다 ({words.join(", ")})
        </p>
      ) : null}
      {glossaryEnv ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">● .env 의 MEETING_GLOSSARY 를 씁니다</p>
      ) : null}
      {relistenEnv ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
          ● .env 의 MEETING_RELISTEN 을 씁니다 ({relisten ? "켬" : "끔"})
        </p>
      ) : null}
      {polishEnv ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
          ● .env 의 MEETING_POLISH 를 씁니다 ({polish ? "켬" : "끔"})
        </p>
      ) : null}
      {env && wakeEnv && glossaryEnv && relistenEnv && polishEnv ? null : (
        <form action={saveMeetingAiAction} aria-label="회의 받아쓰기" className="mt-3 space-y-3">
          {env ? null : (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="on" value="1" defaultChecked={on} />
              회의 녹음을 받아쓴다
            </label>
          )}
          {relistenEnv ? null : (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="relisten" value="1" defaultChecked={relisten} className="mt-1" />
              <span>
                녹음 파일을 남긴다
                <span className="block text-xs text-muted">
                  녹음을 서버에 암호화해 남겨 둡니다(1시간에 약 110MB). 회의 화면에서 다시 듣고, 말이 빠졌을 때
                  「⋯ › 녹음으로 다시 받아쓰기」 를 누를 수 있습니다(저절로 하지 않습니다). 「녹음 파일 지우기」 로
                  지웁니다.
                </span>
              </span>
            </label>
          )}
          {polishEnv ? null : (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="polish" value="1" defaultChecked={polish} className="mt-1" />
              <span>
                끝나면 AI 가 대본을 다듬는다
                <span className="block text-xs text-muted">
                  잘못 알아들은 말 · 용어를 앞뒤 흐름과 용어집으로 바로잡은 뒤 요약 · 회의록을 씁니다. 엔진은 위
                  「일마다 쓸 엔진」 의 「회의 대본 다듬기」 를 따르고, 대본이 그 엔진으로 갑니다. 회의 화면의
                  대본 탭의 「AI에게 고쳐 달라기」 로도 할 수 있습니다.
                </span>
              </span>
            </label>
          )}
          {wakeEnv ? null : (
            <label className="block text-sm">
              호출어
              <span className="ml-2 text-xs text-muted">
                회의 중에 이 이름을 부르면(「푸딩아, 이거 할 일로 넣어」) 그 자리에서 카드를 띄웁니다. 쉼표로 여러
                개. 「아 · 야 · 님」 은 붙이지 않아도 됩니다. 비우면 「비서」
              </span>
              <input
                name="wake"
                defaultValue={wake}
                placeholder="비서"
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40"
              />
            </label>
          )}
          {glossaryEnv ? null : (
            <label className="block text-sm">
              용어집
              <span className="ml-2 text-xs text-muted">
                참석자 이름 · 회사 · 프로젝트 · 전문 용어를 적어 두면 받아쓸 때 이 표기로 적습니다. 쉼표나 줄로 나눕니다.
              </span>
              <textarea
                name="glossary"
                defaultValue={glossary}
                placeholder={"홍길동, OSS-PI, NMS, 오픈클로"}
                maxLength={2000}
                rows={3}
                className="mt-1 w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40"
              />
            </label>
          )}
          <SubmitButton className={primary}>
            저장
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
