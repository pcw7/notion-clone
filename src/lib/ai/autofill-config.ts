/**
 * AI 자동 채우기의 설정 — 속성 config 의 `ai_autofill` (62번 트랙 AF-1 · F-10-05 · 순수 · 화면과 서버가 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ① ②
 *
 * 저장 모양(`property.config.ai_autofill` — 다른 키는 건드리지 않는다):
 *
 *   { kind, language?, source_property_id?, instruction?, set_by, set_at }
 *
 *   kind               summary · translate · key_info · custom — 노션의 Basic 넷(AI summary · AI translation · AI key info · Custom autofill)
 *                      + categorize(분류 — 선택 · 다중 선택의 "Tag or categorize entries" · AF-3)
 *   language           translate 만 — 번역(AI-4)의 일곱 언어(`EDIT_LANGUAGES` 와 같다 — 단위 시험이 지킨다)
 *   source_property_id translate 만 · 선택 — 번역할 칸(그 표의 제목 · 텍스트 속성 · 자기 말고). 없으면 행의 제목
 *   instruction        custom 은 1~300자 · key_info · categorize 는 선택(무엇을 뽑을지 · 무엇으로 나눌지) — 앞뒤 공백 없음(고치기(AI-3)의
 *                      직접 지시와 같은 상한)
 *   trigger            언제 — create(페이지를 만들 때) · edit(페이지를 고칠 때). 없으면 수동(AF-1 의 설정은 그대로 수동 · AF-2)
 *   set_by · set_at    켠 사람 · 시각(AF-2 의 자동 트리거가 그 사람으로 돈다 — 위임 `resolveDelegatedContext`)
 *
 * **타입마다 종류**(`AUTOFILL_KINDS_BY_TYPE` · AF-3 · 정본 [AF-3] ①) — 텍스트: 요약 · 번역 · 핵심 정보 · 직접 지시 · 선택 · 다중 선택: 분류 ·
 * 직접 지시 · 숫자 · 날짜: 핵심 정보 · 직접 지시. 받기(`setAutofill`)와 읽기(`readAutofillConfig` — 타입을 받는다) 둘 다 본다 — 화면만 거르지
 * 않는다.
 *
 * 읽기는 관대하다(`readAutofillConfig` — 모양이 틀리거나 그 타입에 맞지 않는 종류면 없는 것) · 받기는 엄격하다(`parseAutofillSettings`). 이
 * 모듈은 런타임에 다른 모듈을 끌어오지 않는다 — 표의 첫 JS 에 드는 머리 표 · 칸 단추가 쓴다.
 */

import type { EditLanguage } from './edit-prompt.ts'

export const AUTOFILL_KINDS = ['summary', 'translate', 'key_info', 'categorize', 'custom'] as const
export type AutofillKind = (typeof AUTOFILL_KINDS)[number]

export const AUTOFILL_KIND_LABEL: Readonly<Record<AutofillKind, string>> = {
  summary: '요약',
  translate: '번역',
  key_info: '핵심 정보',
  categorize: '분류',
  custom: '직접 지시',
}

/** 자동 채우기를 켤 수 있는 속성 타입 — 텍스트(AF-1) · 선택 · 다중 선택 · 숫자 · 날짜(AF-3). */
export const AUTOFILL_TYPES = ['rich_text', 'select', 'multi_select', 'number', 'date'] as const
export type AutofillType = (typeof AUTOFILL_TYPES)[number]

/**
 * 타입마다 고를 수 있는 종류(첫째가 기본). 요약 · 번역은 글을 쓰는 일이라 텍스트만 · 분류는 옵션에서 고르는 일이라 선택 · 다중 선택만 · 숫자 ·
 * 날짜는 페이지에서 값 하나를 뽑는 일(핵심 정보)이다. 직접 지시는 모두 — 답의 모양은 타입이 정한다(`autofill-prompt.ts`).
 */
export const AUTOFILL_KINDS_BY_TYPE: Readonly<Record<AutofillType, readonly AutofillKind[]>> = {
  rich_text: ['summary', 'translate', 'key_info', 'custom'],
  select: ['categorize', 'custom'],
  multi_select: ['categorize', 'custom'],
  number: ['key_info', 'custom'],
  date: ['key_info', 'custom'],
}

/** 번역의 대상 언어 — `edit-prompt.ts` 의 `EDIT_LANGUAGES` 와 같은 목록(여기서 그 모듈을 끌어오지 않으려고 적는다 · 시험이 같음을 본다). */
export const AUTOFILL_LANGUAGES: readonly EditLanguage[] = ['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de']

/** 지시의 상한 — 고치기(AI-3)의 `EDIT_INSTRUCTION_MAX` 와 같다. */
export const AUTOFILL_INSTRUCTION_MAX = 300

/** 자동 채우기를 켤 수 있는 속성 타입인가(텍스트 · 선택 · 다중 선택 · 숫자 · 날짜). */
export const canAutofillType = (type: string): type is AutofillType => (AUTOFILL_TYPES as readonly string[]).includes(type)

/** 그 타입에서 그 종류를 쓸 수 있나 — 받기 · 읽기가 함께 본다. */
export const autofillKindFits = (type: string, kind: AutofillKind): boolean => canAutofillType(type) && AUTOFILL_KINDS_BY_TYPE[type].includes(kind)

/** 언제 채우나(노션의 Basic 셋 — 수동 · 페이지를 만들 때 · 페이지를 고칠 때 · AF-2). */
export const AUTOFILL_TRIGGERS = ['manual', 'create', 'edit'] as const
export type AutofillTrigger = (typeof AUTOFILL_TRIGGERS)[number]

/** 사람이 고르는 것 — 화면 · 요청의 모양. */
export type AutofillSettings = {
  readonly kind: AutofillKind
  /** 언제 — 없으면 수동. */
  readonly trigger: AutofillTrigger
  /** translate 만(아니면 null). */
  readonly language: EditLanguage | null
  /** translate 만 · 없으면 행의 제목(null). */
  readonly sourcePropertyId: string | null
  /** custom 은 꼭 · key_info 는 선택 · 다른 것은 null. */
  readonly instruction: string | null
}

/** 저장된 설정 — 고른 것 + 켠 사람 · 시각. */
export type AutofillConfig = AutofillSettings & {
  readonly setBy: string | null
  readonly setAt: string | null
}

const isKind = (v: unknown): v is AutofillKind => typeof v === 'string' && (AUTOFILL_KINDS as readonly string[]).includes(v)
const isLanguage = (v: unknown): v is EditLanguage => typeof v === 'string' && (AUTOFILL_LANGUAGES as readonly string[]).includes(v)
/** 속성 id 의 모양(nanoid 21 · base62 — `property.ts` `newPropertyId`). 다른 것은 받지 않는다. */
const isPropertyId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)

function cleanInstruction(raw: unknown): string | null | 'bad' {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') return 'bad'
  const text = raw.trim()
  if (text === '') return null
  return text.length > AUTOFILL_INSTRUCTION_MAX ? 'bad' : text
}

/**
 * 받은 설정(요청 · `{ kind, trigger?, language?, sourcePropertyId?, instruction? }`)을 검사한다 — 종류에 맞지 않는 칸은 버린다(번역이 아닌데
 * 언어 · 지시가 필요 없는데 지시). 직접 지시가 비었거나 300자를 넘거나 번역에 언어가 없거나 모르는 트리거면 거부. 트리거가 없으면 수동.
 */
export function parseAutofillSettings(raw: unknown): { readonly ok: true; readonly value: AutofillSettings } | { readonly ok: false } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false }
  const b = raw as Record<string, unknown>
  if (!isKind(b.kind)) return { ok: false }
  const trigger = b.trigger === undefined || b.trigger === null ? 'manual' : b.trigger
  if (!(AUTOFILL_TRIGGERS as readonly unknown[]).includes(trigger)) return { ok: false }
  const when = trigger as AutofillTrigger
  const instruction = cleanInstruction(b.instruction)
  if (instruction === 'bad') return { ok: false }
  if (b.kind === 'translate') {
    if (!isLanguage(b.language)) return { ok: false }
    const source = b.sourcePropertyId === undefined || b.sourcePropertyId === null ? null : b.sourcePropertyId
    if (source !== null && !isPropertyId(source)) return { ok: false }
    return { ok: true, value: { kind: 'translate', trigger: when, language: b.language, sourcePropertyId: source, instruction: null } }
  }
  if (b.kind === 'custom' && instruction === null) return { ok: false }
  return {
    ok: true,
    value: { kind: b.kind, trigger: when, language: null, sourcePropertyId: null, instruction: b.kind === 'summary' ? null : instruction },
  }
}

/**
 * 속성의 config → 설정. 없거나 모양이 틀리거나 **그 타입에 맞지 않는 종류**(텍스트의 요약이 선택 속성에 남은 것 등)면 null(그 속성은 자동
 * 채우기가 꺼진 것과 같다 — 저절로 부르지 않는 쪽).
 */
export function readAutofillConfig(config: unknown, type: string): AutofillConfig | null {
  if (!canAutofillType(type) || typeof config !== 'object' || config === null) return null
  const stored = (config as { ai_autofill?: unknown }).ai_autofill
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return null
  const s = stored as Record<string, unknown>
  // 모르는 트리거는 수동으로 읽는다(설정은 살린다 — 저절로 부르지 않는 쪽으로 실패한다)
  const trigger = (AUTOFILL_TRIGGERS as readonly unknown[]).includes(s.trigger) ? s.trigger : undefined
  const parsed = parseAutofillSettings({ kind: s.kind, trigger, language: s.language, sourcePropertyId: s.source_property_id, instruction: s.instruction })
  if (!parsed.ok || !autofillKindFits(type, parsed.value.kind)) return null
  return {
    ...parsed.value,
    setBy: typeof s.set_by === 'string' ? s.set_by : null,
    setAt: typeof s.set_at === 'string' ? s.set_at : null,
  }
}

/** 설정 → 저장 모양(`config.ai_autofill`). */
export function storedAutofill(settings: AutofillSettings, setBy: string, setAt: string): Record<string, unknown> {
  return {
    kind: settings.kind,
    ...(settings.trigger === 'manual' ? {} : { trigger: settings.trigger }),
    ...(settings.language === null ? {} : { language: settings.language }),
    ...(settings.sourcePropertyId === null ? {} : { source_property_id: settings.sourcePropertyId }),
    ...(settings.instruction === null ? {} : { instruction: settings.instruction }),
    set_by: setBy,
    set_at: setAt,
  }
}

/** 머리 표의 제목 — "AI 자동 채우기: 요약" 같은 한 줄. */
export const autofillTitle = (settings: Pick<AutofillSettings, 'kind'>): string => `AI 자동 채우기: ${AUTOFILL_KIND_LABEL[settings.kind]}`
