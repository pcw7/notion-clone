/**
 * 평문 붙여넣기의 마크다운 → 블록 (MK-1 · F-01-10 · 순수 · 지연 로드)
 *
 * 정본: 00-canonical-data-model.md [보강 MK-1]
 *
 * 변환기는 새로 만들지 않는다 — 가져오기 · AI 답이 쓰는 `import/markdown.ts`(`marked` 의 렉서)를 `lossless` 로 켠다. 이 파일은 `marked` 를 끌고
 * 오므로 **페이지가 처음 받는 JS 에 들지 않게** `block-clipboard.ts` 가 동적으로만 부른다(편집기에 초점이 들 때 미리 받는다).
 *
 *   · 첫 `#` 도 헤딩 블록이다(`keepTitle`) — 붙여넣기에는 제목으로 뺄 페이지가 없다
 *   · 글이 사라지지 않는다 — 날 HTML · 주석 · 링크 정의 · 상대 주소 이미지 · 위험한 링크의 주소는 글자로 남는다(`lossless`)
 *   · 문단 안의 홑 줄바꿈은 줄로 남는다(마크다운은 합치지만 붙여넣은 글의 줄을 지킨다 — 블록 안 줄바꿈 `\n`)
 *   · 위험한 주소(`javascript:`)는 링크가 되지 않는다(`SAFE_LINK`)
 *   · 블록 검증(`validateDoc`)을 못 지나는 모양이 나오면 null — 부르는 쪽이 줄마다 문단으로 떨어진다
 */

import { markdownToDoc } from '../import/markdown.ts'
import { validateDoc, type EditorBlock } from './document.ts'

/** 마크다운 → 블록들. 읽을 수 없거나(검증 실패) 비었으면 null. */
export function markdownPasteBlocks(markdown: string): EditorBlock[] | null {
  const { doc } = markdownToDoc(markdown, null, { keepTitle: true, lossless: true })
  const blocks = [...doc.blocks]
  if (blocks.length === 0) return null
  if (validateDoc({ blocks }).length > 0) return null
  return blocks
}
