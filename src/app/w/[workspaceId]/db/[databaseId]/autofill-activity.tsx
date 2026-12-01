'use client'

/**
 * AI 자동 채우기의 활동 · 일시정지 (62번 트랙 AF-4 · F-10-05 · 정본 §3.10 [AF-4] ⑤ ⑥)
 *
 * 활동 = 이 속성의 실행 기록(`automation_run`)을 최근부터 스물 — 언제 · 어떻게(수동(누른 사람) · 자동 · 예약) · 결과(채움 · 몇 칸을 쓰고 버렸나 ·
 * 몇 행 · 한도 · 맞는 값 없음 · 옵션과 맞지 않음 · 모양이 틀림 · 켠 사람이 표를 못 고쳐 꺼짐 …). Basic(AF-1 ~ AF-3)에도 같다.
 *
 * 일시정지 — 자동 트리거(만들 때 · 고칠 때 · 예약)가 있으면 "일시정지" · 멈췄으면 "다시 시작". 구조를 고칠 수 있는 사람만 누를 수 있다(서버가
 * 막는다 — 못 하면 문구). 수동 채우기는 멈춰도 된다.
 *
 * 패널(메뉴에서 열 때 받는다)만 부른다 — 표의 첫 JS 에 들지 않는다.
 */

import { activityText, type AutofillStatusJson } from '@/lib/ai/autofill-client'

const BUTTON = 'rounded-md border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-700'

export function AutofillActivityList({
  status,
  pausable,
  busy,
  onPause,
}: {
  status: AutofillStatusJson
  /** 자동 트리거가 저장돼 있다(닻이 있다) — 일시정지를 보인다. */
  pausable: boolean
  busy: boolean
  onPause: (paused: boolean) => void
}) {
  const items = status.activity ?? []
  const paused = !status.enabled && status.disabledReason === 'paused'
  return (
    <div className="flex flex-col gap-1 border-t border-neutral-200 px-1 pt-2 dark:border-neutral-700" data-testid="autofill-activity">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">활동</p>
        {pausable && (status.enabled || paused) && (
          <button
            type="button"
            role="switch"
            aria-checked={!paused}
            data-testid="autofill-pause"
            disabled={busy}
            onClick={() => onPause(!paused)}
            className={`${BUTTON} ${paused ? 'text-violet-700 dark:text-violet-300' : ''}`}
          >
            {paused ? '다시 시작' : '일시정지'}
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-400" data-testid="autofill-activity-empty">
          아직 실행이 없습니다.
        </p>
      ) : (
        <ul className="flex max-h-36 flex-col gap-0.5 overflow-y-auto" data-testid="autofill-activity-list">
          {items.map((a) => (
            <li
              key={a.id}
              data-testid="autofill-activity-item"
              data-origin={a.origin}
              data-status={a.status}
              className={`text-xs tabular-nums ${a.status === 'failed' ? 'text-amber-700 dark:text-amber-300' : 'text-neutral-600 dark:text-neutral-300'}`}
            >
              {activityText(a)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
