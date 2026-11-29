"use client";

import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";

/**
 * 폼을 보내는 버튼. 누른 뒤 처리하는 동안 버튼 자리에 도는 표시를 보이고 다시
 * 누르지 못하게 한다. 느리면 눌렸는지 알 수 없었다. 0.2초 안에 끝나면 보이지 않는다
 * (CSS 가 늦게 띄운다 - globals.css 의 [data-busy]).
 *
 * 한 폼에 버튼이 여럿이면 누른 것만 돈다. 폼 밖에서 form="아이디" 로 보내는 버튼은
 * useFormStatus 가 닿지 않아, 그 폼 안에 둔 FormBusy 가 알려 준다.
 *
 * 스크립트가 없어도 보통 버튼으로 그려진다 - 폼은 그대로 보내진다.
 */
export default function SubmitButton({
  children,
  onClick,
  disabled,
  ...rest
}: Omit<ComponentProps<"button">, "type">) {
  const status = useFormStatus();
  const remote = useSyncExternalStore(
    subscribe,
    () => (rest.form ? busyForms.has(rest.form) : false),
    () => false,
  );
  const pending = rest.form ? remote : status.pending;
  const [clicked, setClicked] = useState(false);
  const [wasPending, setWasPending] = useState(pending);
  // 처리가 끝나면 누른 표시를 거둔다(렌더 중에 맞추는 React 권장 방식)
  if (pending !== wasPending) {
    setWasPending(pending);
    if (!pending) setClicked(false);
  }
  const busy = pending && clicked;

  return (
    <button
      type="submit"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-busy={busy ? "" : undefined}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) setClicked(true);
      }}
    >
      <span className="submit-label">{children}</span>
      <span aria-hidden className="submit-spinner" />
    </button>
  );
}

/** form="아이디" 로 보내는 버튼을 위해 그 폼 안에 둔다. 폼의 처리 상태를 알린다 */
export function FormBusy({ id }: { id: string }) {
  const { pending } = useFormStatus();
  useEffect(() => {
    if (!pending) return;
    busyForms.add(id);
    emit();
    return () => {
      busyForms.delete(id);
      emit();
    };
  }, [pending, id]);
  return null;
}

const busyForms = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) fn();
}
