/**
 * AI 채팅의 답 → 새 페이지의 본문 (QA-3 · F-10-17 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 QA-0] [QA-3]
 *
 * 변환은 AI-2 의 받아들이기와 **같은 것**이다(`aiAnswerBlocks` — 가져오기의 마크다운 → 블록 · 첫 `#` 도 헤딩 블록으로 둔다). 두 번째 변환기를
 * 두지 않는다. 그 뒤 글 속의 `[n]` 중 그 답의 출처이고 **지금** 볼 수 있는 것만 그 구절의 블록 링크로 감싼다(`chatSourceHref` —
 * `/w/{ws}/{page}#{block}` · 채팅 화면의 인용과 같은 주소 · 블록 링크 F-01-08 의 꼴). 묶음 `[1, 2]` 은 번호마다. 볼 수 없게 된 출처 · 그 턴에
 * 없던 번호는 글 그대로다 — 링크의 글은 `[n]` 뿐이라 제목이 새지 않는다(주소는 id 만 — 그 페이지를 못 보는 사람에게는 없는 페이지다).
 *
 * 건드리지 않는 것: 코드 블록 · 코드 꾸밈의 글자 · 이미 링크인 글 · 멘션 · 수식. 한 줄의 조각이 상한(`MAX_RICH_TEXT_RUNS`)을 넘게 되면 그 줄은
 * 링크 없이 둔다(글은 그대로 · 링크하지 않은 인용으로 센다).
 */

import { MAX_RICH_TEXT_RUNS, type RichTextRun } from '../contracts/rich-text.ts'
import { aiAnswerBlocks } from '../editor/ai-insert.ts'
import type { EditorBlock } from '../editor/document.ts'
import { chatSourceHref, citationParts, type ChatSourcePage } from './chat-shared.ts'

/** 답의 출처 하나 — 저장된 번호 · 페이지 · 블록 + 저장하는 순간 그 사람이 볼 수 있는가(파일의 출처는 부르는 쪽이 뺐다 — FI-1). */
export type ChatPageSource = Pick<ChatSourcePage, 'n' | 'pageId' | 'blockId'> & { readonly viewable: boolean }

export type ChatAnswerPage = {
  readonly blocks: EditorBlock[]
  /** 링크가 된 인용 수. */
  readonly linked: number
  /** 링크하지 않은 인용 수 — 지금 볼 수 없는 출처(또는 조각 상한). */
  readonly unlinked: number
}

type Tally = { linked: number; unlinked: number }

const textPiece = (base: RichTextRun, content: string, url: string | null): RichTextRun => ({
  ...base,
  plain_text: content,
  href: url,
  text: { content, link: url === null ? null : { url } },
})

/** 한 줄의 조각들 — 인용을 링크로 · 바꾼 것이 없으면 그대로. */
function linkCitations(runs: readonly RichTextRun[], workspaceId: string, sources: readonly ChatPageSource[], tally: Tally): readonly RichTextRun[] {
  const out: RichTextRun[] = []
  const local: Tally = { linked: 0, unlinked: 0 }
  for (const run of runs) {
    const content = run.text?.content ?? ''
    if (run.type !== 'text' || run.annotations.code || run.text?.link != null || !content.includes('[')) {
      out.push(run)
      continue
    }
    let buffer = ''
    const flush = () => {
      if (buffer !== '') out.push(textPiece(run, buffer, null))
      buffer = ''
    }
    for (const part of citationParts(content, sources)) {
      if (part.kind === 'text') buffer += part.text
      else if (!part.source.viewable) {
        buffer += part.text
        local.unlinked += 1
      } else {
        flush()
        out.push(textPiece(run, part.text, chatSourceHref(workspaceId, part.source)))
        local.linked += 1
      }
    }
    flush()
  }
  if (local.linked === 0) {
    tally.unlinked += local.unlinked
    return runs
  }
  if (out.length > MAX_RICH_TEXT_RUNS) {
    tally.unlinked += local.linked + local.unlinked
    return runs
  }
  tally.linked += local.linked
  tally.unlinked += local.unlinked
  return out
}

function linkBlock(block: EditorBlock, workspaceId: string, sources: readonly ChatPageSource[], tally: Tally): EditorBlock {
  if (block.type === 'code') return block
  const title = linkCitations(block.title, workspaceId, sources, tally)
  const cells = block.properties?.cells
  const linkedCells = Array.isArray(cells)
    ? { properties: { ...block.properties, cells: (cells as RichTextRun[][]).map((cell) => linkCitations(cell, workspaceId, sources, tally)) } }
    : {}
  const children = block.children === undefined ? {} : { children: block.children.map((c) => linkBlock(c, workspaceId, sources, tally)) }
  return { ...block, title, ...linkedCells, ...children }
}

/** 답(마크다운)과 그 출처 → 새 페이지의 블록 · 링크한 인용 수. 빈 답이면 블록이 없다. */
export function chatAnswerBlocks(workspaceId: string, answer: string, sources: readonly ChatPageSource[]): ChatAnswerPage {
  const tally: Tally = { linked: 0, unlinked: 0 }
  const blocks = aiAnswerBlocks(answer).map((b) => linkBlock(b, workspaceId, sources, tally))
  return { blocks, linked: tally.linked, unlinked: tally.unlinked }
}
