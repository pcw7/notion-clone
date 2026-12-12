/**
 * 코멘트 입력 글 ↔ 런 변환 — CM-1 (순수 모듈 · 화면이 `textarea` 하나로 멘션을 다루게 한다)
 *
 * 입력은 글 하나(`textarea`)이고 멘션은 그 안의 `@이름` 글자다. 멘션 목록(`DraftMention`)이 "그 글자가 누구인가" 를 들고 있다.
 *
 *   · `runsToDraft`  — 저장된 런 → 글 + 목록. 멘션은 `@이름` 으로 펼치고 목록에 넣는다(멘션 런은 `plain_text` 가 비어 있다 — 이름은
 *     부르는 쪽이 지금 이름을 준다). 멘션이 아닌 런의 서식 · 링크는 화면이 만들 수 없으니 글만 남기고 `lossy` 로 알린다.
 *   · `draftToRuns`  — 글 + 목록 → 런. 글 안에 **그대로 남아 있는** `@이름` 만 멘션 런이다(이름 글자를 고쳤으면 평문).
 *
 * 짝짓기 규칙: 같은 이름이 여러 번 나오면 모두 같은 사람이다. 서로 다른 사람이 같은 이름이면 목록(고른 순서)의 앞에서부터 나오는 차례대로
 * 짝짓는다 — 더 나오면 마지막 사람이다. 이름이 겹치면(`@김` · `@김철수`) 긴 쪽이 먼저다.
 */

import {
  groupMentionRun,
  mentionTarget,
  pageMentionRun,
  sameAnnotations,
  splitText,
  textRun,
  userMentionRun,
  DEFAULT_ANNOTATIONS,
  type MentionTarget,
  type RichTextRun,
} from '../contracts/rich-text.ts'

export type DraftMention = { readonly label: string; readonly target: MentionTarget }

export type Draft = {
  readonly text: string
  readonly mentions: DraftMention[]
  /** 서식 · 링크 · 지원하지 않는 런이 있었다 — 고치면 그것들은 글로만 남는다. */
  readonly lossy: boolean
}

const UNKNOWN_USER = '알 수 없는 사용자'
const UNKNOWN_PAGE = '접근할 수 없는 페이지'

/** 입력 글에 넣을 이름표 — 줄바꿈은 공백으로(이름표가 줄을 가르지 않게). */
export function mentionLabel(name: string | null, kind: MentionTarget['kind']): string {
  const base = (name ?? '').replace(/\s+/g, ' ').trim()
  return `@${base === '' ? (kind === 'user' ? UNKNOWN_USER : kind === 'group' ? '알 수 없는 그룹' : UNKNOWN_PAGE) : base}`
}

const isPlain = (run: RichTextRun): boolean =>
  sameAnnotations(run.annotations ?? DEFAULT_ANNOTATIONS, DEFAULT_ANNOTATIONS) && (run.text?.link?.url ?? null) === null && (run.href ?? null) === null

export function runsToDraft(
  runs: readonly RichTextRun[],
  /** 멘션이 가리키는 지금 이름(모르면 null). */
  nameOf: (target: MentionTarget) => string | null,
): Draft {
  let text = ''
  let lossy = false
  const mentions: DraftMention[] = []
  for (const run of runs) {
    const target = mentionTarget(run)
    if (target !== null) {
      const label = mentionLabel(nameOf(target), target.kind)
      text += label
      mentions.push({ label, target })
      if (!isPlain(run)) lossy = true
      continue
    }
    text += typeof run.plain_text === 'string' ? run.plain_text : ''
    if (run.type !== 'text' || !isPlain(run)) lossy = true
  }
  return { text, mentions, lossy }
}

export function draftToRuns(text: string, mentions: readonly DraftMention[]): RichTextRun[] {
  // 공백뿐인 글은 멘션을 찾지 않는다 — 서버의 빈 코멘트 규칙(`empty`)이 그대로 막는다.
  if (text.trim() === '') return [textRun(text)]

  const byLabel = new Map<string, MentionTarget[]>()
  for (const m of mentions) {
    if (m.label.length < 2) continue
    const list = byLabel.get(m.label) ?? []
    list.push(m.target)
    byLabel.set(m.label, list)
  }
  const labels = [...byLabel.keys()].sort((a, b) => b.length - a.length)
  const seen = new Map<string, number>()

  const out: RichTextRun[] = []
  let from = 0
  const flush = (to: number): void => {
    for (const piece of splitText(text.slice(from, to))) out.push(textRun(piece))
  }

  let i = 0
  while (i < text.length) {
    if (text[i] === '@') {
      const label = labels.find((l) => text.startsWith(l, i))
      if (label !== undefined) {
        flush(i)
        const targets = byLabel.get(label) ?? []
        const k = seen.get(label) ?? 0
        seen.set(label, k + 1)
        const target = targets[Math.min(k, targets.length - 1)]
        out.push(target.kind === 'user' ? userMentionRun(target.id) : target.kind === 'group' ? groupMentionRun(target.id) : pageMentionRun(target.id))
        i += label.length
        from = i
        continue
      }
    }
    i += 1
  }
  flush(text.length)
  return out
}

/** 글이 바뀐 뒤 — 글에 더는 없는 이름표는 목록에서 뺀다(남겨 두면 뒤의 같은 이름과 짝이 어긋난다). */
export function pruneMentions(text: string, mentions: readonly DraftMention[]): DraftMention[] {
  return mentions.filter((m) => text.includes(m.label))
}
