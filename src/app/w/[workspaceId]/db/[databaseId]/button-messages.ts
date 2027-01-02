/**
 * 버튼 속성의 글자 — 실행 결과 한 줄 · 편집기 거절의 까닭 (자동화 5a-3 · 5c-3a · F-03-15 · F-08-13 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ④ ⑩ ⑭
 *
 * 액션의 거절(`buttonActionProblemMessage`)은 DB automation 편집기도 쓴다 — 같은 액션 · 같은 검사다.
 */

export type ButtonTone = 'ok' | 'warn' | 'error'

type RunLike = {
  readonly status: string
  readonly steps: readonly { readonly status: string; readonly reason?: string; readonly edited?: number; readonly omitted?: number }[]
}

/** "조건에 맞는 행 고치기" 단계의 결과 글(EP-1) — 실행 기록(`automation-messages.ts`)도 같은 글을 쓴다. */
export function editedRowsText(edited: number, omitted = 0): string {
  if (edited === 0 && omitted === 0) return '맞는 행이 없습니다'
  return omitted > 0 ? `행 ${edited}개를 고쳤습니다 · 고칠 수 없는 ${omitted}개는 건너뛰었습니다` : `행 ${edited}개를 고쳤습니다`
}

/** "조건에 맞는 행 고치기" 가 실패한 까닭(EP-1) — 실행 기록도 같은 글. */
export const EDIT_ROWS_FAILED: Readonly<Record<string, string>> = {
  invalid_filter: '조건이 쓰는 속성이 바뀌었습니다 — 버튼 설정에서 조건을 다시 정하세요',
  too_many_rows: '맞는 행이 200개를 넘어 고치지 않았습니다',
}

const FAILED_REASON: Record<string, string> = {
  ...EDIT_ROWS_FAILED,
  unknown_property: '고칠 속성이 사라졌습니다',
  readonly_property: '고칠 수 없는 속성입니다',
  invalid_value: '값이 그 속성에 맞지 않습니다',
  unknown_template: '템플릿이 사라졌습니다',
}

const REFUSED: Record<string, string> = {
  forbidden: '이 표의 값을 고칠 권한이 없습니다.',
  not_found: '버튼을 찾을 수 없습니다.',
  disabled: '꺼진 버튼입니다.',
  invalid_key: '다시 눌러 주세요.',
}

/** 누른 결과 한 줄 — 실행 기록이 있으면 그 상태로, 없으면(거절) 서버의 까닭으로. */
export function buttonRunMessage(run: RunLike | null, error?: string): { readonly text: string; readonly tone: ButtonTone } {
  if (run === null) return { text: REFUSED[error ?? ''] ?? '실행하지 못했습니다.', tone: 'error' }
  if (run.status === 'success') {
    if (run.steps.length === 0) return { text: '할 일이 없습니다 — "버튼 설정"에서 액션을 더하세요.', tone: 'warn' }
    const edits = run.steps.filter((s) => s.edited !== undefined)
    if (edits.length === 0) return { text: '완료', tone: 'ok' }
    return {
      text: edits.map((s) => editedRowsText(s.edited!, s.omitted)).join(' / '),
      tone: edits.some((s) => (s.omitted ?? 0) > 0) ? 'warn' : 'ok',
    }
  }
  if (run.status === 'partial') {
    const skipped = run.steps.filter((s) => s.status === 'skipped').length
    return { text: `일부를 건너뛰었습니다 — ${skipped}개(권한 · 잠금)`, tone: 'warn' }
  }
  const failed = run.steps.find((s) => s.status === 'failed')
  const why = failed?.reason === undefined ? undefined : FAILED_REASON[failed.reason]
  return { text: `실행하지 못했습니다${why === undefined ? '' : ` — ${why}`}. 아무것도 바뀌지 않았습니다.`, tone: 'error' }
}

const PROBLEM: Record<string, string> = {
  invalid: '액션의 모양이 맞지 않습니다.',
  unsupported_action: '아직 실행할 수 없는 액션입니다.',
  too_many_actions: '액션은 20개까지입니다.',
  too_many_cells: '한 액션의 값은 50개까지입니다.',
  empty_cells: '바꿀 값을 하나 이상 넣으세요.',
  unknown_property: '없는 속성이거나 값을 넣을 수 없는 속성입니다.',
  readonly_property: '읽기 전용 속성입니다.',
  invalid_value: '값이 그 속성에 맞지 않습니다.',
  unknown_data_source: '볼 수 없는 표입니다.',
  invalid_filter: '조건이 표의 속성 · 선택지와 맞지 않습니다 — 조건을 다시 정하세요.',
  unknown_template: '그 표의 템플릿이 아닙니다.',
  invalid_url: '받는 주소는 https 로 시작하는 바깥 주소여야 합니다.',
  invalid_header: '헤더가 맞지 않습니다 — 이름은 영문 · 숫자 · 하이픈, 정해진 이름(Host · Content-Type …)은 못 쓰고, 값은 1,024자 · 10개까지입니다.',
  too_many_webhooks: '웹훅은 다섯 개까지입니다.',
  unknown_ref: '받는 주소와 헤더 값을 넣으세요 — 그대로 둘 저장된 값이 없습니다.',
  plan_required: '이 요금제에서는 웹훅을 보낼 수 없습니다.',
  webhooks_disabled: '이 워크스페이스는 웹훅을 껐습니다 — 소유자가 설정 → 보안에서 다시 켤 수 있습니다.',
  invalid_blocks: '넣을 블록이 맞지 않습니다 — 하나 이상 · 50개까지 · 글 계열만(하위 페이지 · 데이터베이스 · 이미지 · 버튼은 넣을 수 없습니다).',
  unsupported_here: '여기서는 쓸 수 없는 액션입니다 — 블록 넣기는 본문의 버튼에서만 됩니다.',
  invalid_input: '알림을 받을 멤버나 사람 칸을 하나 이상 고르세요 — 메시지는 500자까지입니다.',
  too_many_recipients: '알림을 받을 멤버는 20명까지입니다.',
  unknown_recipient: '이 워크스페이스의 멤버가 아닌 사람(게스트 포함)은 고를 수 없습니다.',
  invalid_open_url: '여는 주소는 http 또는 https 주소여야 합니다(2,000자까지).',
  unknown_page: '볼 수 있는 페이지를 고르세요.',
  too_many_opens: '"페이지 · 주소 열기"는 버튼마다 하나입니다.',
  no_created_page: '"방금 만든 페이지"는 앞에 "다른 표에 행 추가"가 있어야 합니다.',
  confirmation_text: '묻는 글을 적으세요 — 300자까지입니다.',
  confirmation_label: '단추 글은 30자까지입니다.',
  too_many_confirmations: '"실행 전에 묻기"는 버튼마다 하나입니다.',
  confirmation_not_first: '"실행 전에 묻기"는 맨 앞에 두어야 합니다.',
  needs_row: '정한 시각마다 도는 자동화에는 트리거된 행이 없어 쓸 수 없습니다 — 값 바꾸기 · 행의 속성과 수식 · 행의 사람 칸은 못 씁니다.',
  invalid_dynamic: '값의 출처가 그 속성에 맞지 않습니다 — "지금"은 날짜에만, 행의 속성은 같은 타입만(선택지 · 상태 제외) 넣을 수 있습니다. 수식은 식이 읽히고(속성 이름 · 문법) 결과 타입이 받는 속성(수 · 글 · 체크박스 · 날짜)과 같아야 합니다.',
}

const DISABLED: Record<string, string> = {
  webhook_failed: '웹훅을 네 번 보내지 못해 꺼졌습니다. 받는 주소가 살아 있는지 확인한 뒤 다시 켜세요.',
}

/** 꺼진 버튼의 까닭 — 버튼 설정 편집기가 적는다(5c-3b · 정본 ⑮). 까닭이 없으면 사람이 끈 것. */
export function buttonDisabledMessage(reason: string | null): string {
  return reason === null ? '꺼진 버튼입니다.' : (DISABLED[reason] ?? '꺼진 버튼입니다.')
}

/** 버튼 설정의 거절 — 몇 번째 액션의 무엇이 틀렸나. */
export function buttonActionProblemMessage(problem: string | undefined, index: number | undefined): string {
  const text = PROBLEM[problem ?? ''] ?? '버튼을 저장하지 못했습니다.'
  return index === undefined ? text : `${index + 1}번째 액션: ${text}`
}
