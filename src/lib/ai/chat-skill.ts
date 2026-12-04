/**
 * AI 대화에서 쓰는 스킬 — 글 뽑기 · 가리킨 스킬 찾기 · 이어 붙이기 (SK-3 · F-10-19 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-3] ④ ⑥
 *
 * 스킬은 **고른 턴의 지시**다(자동으로 짐작하지 않는다). 읽는 일(권한 · 휴지통 · 스킬인가)은 `chat-skill-store.ts` 가 하고, 여기는 읽은 원문에서
 * 글을 뽑고 · 스킬 글 속 페이지 멘션을 모으고 · 상한 안으로 이어 붙이는 순수한 부분이다.
 */

import { mentionTarget } from '../contracts/rich-text.ts'
import { plainTextForBlocks } from '../editor/block-clipboard.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import type { AskPage } from './ask-prompt.ts'

/** 스킬이 가리킨 스킬을 따라가는 깊이의 상한(고른 스킬 = 0). 이 깊이의 것은 읽되 그 안의 가리킴은 따르지 않는다. */
export const CHAT_SKILL_DEPTH_MAX = 2
/** 한 턴에 싣는 스킬의 수(고른 것 + 다섯) — 읽기 수의 상한. */
export const CHAT_SKILLS_MAX = 6
/** 머리 줄의 제목에서 싣는 글자. */
const SKILL_TITLE_MAX = 120

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text)

/**
 * 스킬 글 속 **페이지 멘션**의 대상 — 글 속 문서 순서 · 겹침 없음 · 소문자 uuid. 블록의 제목 줄(`title` 의 런)만 본다(자식 블록은 깊이 우선으로
 * 따라간다 · 표 칸 · 다른 속성의 멘션은 읽지 않는다). 사람 · 날짜 멘션은 건너뛴다.
 */
export function skillMentionIds(doc: EditorDoc): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      for (const run of block.title) {
        const target = mentionTarget(run)
        if (target === null || target.kind !== 'page') continue
        const id = target.id.toLowerCase()
        if (seen.has(id)) continue
        seen.add(id)
        out.push(id)
      }
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)
  return out
}

/** 스킬의 글 — 원문의 평문(평문 복사와 같은 꼴 · 빈 줄 빼고). 길이는 자르지 않는다(이어 붙이는 쪽이 상한을 건다). */
export function skillTextOf(page: AskPage): string {
  return plainTextForBlocks(page.doc.blocks)
    .split('\n')
    .filter((t) => t.trim() !== '')
    .join('\n')
}

/** 이어 붙일 스킬 하나 — `depth` 0 은 사용자가 고른 것 · 그 밖은 가리켜진 것. */
export type SkillSection = { readonly title: string; readonly text: string; readonly depth: number }

/** 가리켜진 스킬의 머리 표지. */
export const SKILL_REFERENCED_MARK = '(referenced skill) '

/**
 * 스킬들을 한 글로 — 차례대로 `# 제목` 머리(가리켜진 것은 `# (referenced skill) 제목`)로 나눠 잇고 `max` 안으로 자른다. 앞에서부터 자리를 받고
 * 모자라는 쪽에서 잘리며 뒤의 것은 빠진다 — 잘렸으면 `truncated`.
 */
export function assembleSkill(sections: readonly SkillSection[], max: number): { readonly text: string; readonly truncated: boolean } {
  const joined = sections
    .map((s) => `# ${s.depth === 0 ? '' : SKILL_REFERENCED_MARK}${clip(s.title.trim() === '' ? '(untitled)' : s.title.trim(), SKILL_TITLE_MAX)}\n${s.text}`)
    .join('\n\n')
  return joined.length > max ? { text: clip(joined, max), truncated: true } : { text: joined, truncated: false }
}
