/**
 * 평문 붙여넣기가 마크다운을 알아보는 규칙 (MK-1 · F-01-10 · 순수 · DOM 없음 · 변환기(`marked`) 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 MK-1] · 01-block-editor.md F-01-10 *"노션 밖(에디터/메모장)에 붙여넣기 → 마크다운 또는 서식 있는 텍스트로 붙는다"*
 *
 * 이 파일은 **페이지가 처음 받는 JS 에 든다** — 변환기는 지연 로드(`markdown-paste-convert.ts`)라 여기서 부르지 않는다. 여기는 "변환할 글인가"를
 * 가리는 것뿐이다. 잘못 알아보면 보통 글의 기호가 사라지거나(`- ` 가 목록이 되어 `- ` 가 빠진다) 줄이 합쳐지므로 **표시가 뚜렷할 때만** 참이다.
 *
 *   · 강한 표시 하나면 된다 — 헤딩 2~6 · 울타리 · 표 · 할 일 · 굵게 · 취소선 · 링크 · 이미지 · 코드 스팬 · `$$` 수식 · 목록 줄 둘 이상
 *   · 약한 표시는 **서로 다른 종류가 둘 이상**이어야 한다 — 인용(`> ` · 이메일의 인용이 흔하다) · 구분선 · 목록 줄 하나 · 헤딩 1(`# ` · 셸 주석과 같다)
 *   · 헤딩 1 은 "글의 첫 줄이고 다음이 빈 줄"일 때만 혼자서 강하다(`# 제목` + 빈 줄 + 본문 — ChatGPT 의 꼴). 한 줄짜리 `# 설명` 은 셸 주석이라 보통 글이다
 *   · `_` · `*` 한 쌍의 기울임은 표시가 아니다(파일 경로 · 곱셈 · 해시태그가 흔하다)
 */

import { splitText, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from './document.ts'

/** 이보다 긴 글은 읽지 않는다(변환이 입력 크기에 비례한다) — 지금처럼 줄마다 문단. */
export const MAX_MARKDOWN_PASTE_CHARS = 2_000_000

const FENCE = /^ {0,3}(`{3,}|~{3,})[^`]*$/
const HEADING_2_6 = /^ {0,3}#{2,6}[ \t]+\S/
const HEADING_1 = /^ {0,3}#[ \t]+\S/
const TASK = /^\s*[-*+] \[[ xX]\][ \t]+\S/
const LIST = /^\s*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/
const STAR_LIST = /^\s*\*[ \t]+\S/
const QUOTE = /^ {0,3}>[ \t]?\S/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
const DISPLAY_MATH_FENCE = /^\s*\$\$\s*$/
const DISPLAY_MATH_LINE = /^\s*\$\$[^$\n]+\$\$\s*$/
// 인라인 — 앞뒤가 낱말 글자면 표시가 아니다(`x**2 + y**2` · `a~~b~~c`). 한글은 `\w` 가 아니라 붙어 써도 된다.
const BOLD = /(?:^|[^\w*])\*\*(?=\S)[^\n]*?\S\*\*(?![\w*])/
const STRIKE = /(?:^|[^\w~])~~(?=\S)[^\n]*?\S~~(?![\w~])/
const LINK = /\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)/
const IMAGE = /!\[[^\]\n]*\]\([^)\s]+\)/
const CODE_SPAN = /(?:^|[^`\\])`[^`\n]+`(?!`)/

const isBlank = (line: string | undefined): boolean => line === undefined || line.trim() === ''

/** 이 평문에 마크다운의 표시가 있는가(머리말). */
export function looksLikeMarkdown(text: string): boolean {
  if (text.length > MAX_MARKDOWN_PASTE_CHARS || text.trim() === '') return false
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // JSDoc · C 주석의 ` * 줄` 은 목록이 아니다
  const blockComment = lines.some((line) => /^\s*\/\*/.test(line) || /\*\/\s*$/.test(line))

  let listLines = 0
  let displayMath = 0
  let quote = false
  let rule = false
  let heading1 = false
  let heading1Alone = false
  const firstLine = lines.findIndex((line) => !isBlank(line))

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (FENCE.test(line) && lines.length > 1) return true
    if (HEADING_2_6.test(line)) return true
    if (TASK.test(line)) return true
    if (DISPLAY_MATH_LINE.test(line)) return true
    if (DISPLAY_MATH_FENCE.test(line)) displayMath += 1
    if (line.includes('|') && TABLE_DELIMITER.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('|')) return true
    if (HEADING_1.test(line)) {
      heading1 = true
      if (i === firstLine && lines.length > i + 2 && isBlank(lines[i + 1])) heading1Alone = true
    } else if (RULE.test(line)) rule = true
    else if (QUOTE.test(line)) quote = true
    else if (LIST.test(line) && !(blockComment && STAR_LIST.test(line))) listLines += 1
    if (BOLD.test(line) || STRIKE.test(line) || LINK.test(line) || IMAGE.test(line) || CODE_SPAN.test(line)) return true
  }

  if (displayMath >= 2 || listLines >= 2 || heading1Alone) return true
  // 약한 표시 — 서로 다른 종류가 둘 이상
  const weak = [listLines === 1, quote, rule, heading1].filter(Boolean).length
  return weak >= 2
}

// ── 붙여넣을 때 같이 온 HTML ─────────────────────────────────────────

/** 코드 편집기 · 터미널이 색칠해 싣는 꼴 — 뜻 있는 태그가 없다. */
const SHELL_TAGS: ReadonlySet<string> = new Set(['div', 'span', 'br', 'meta', 'pre', 'html', 'head', 'body'])

/**
 * 같이 온 HTML 이 없거나 `div · span · br · meta · pre` 뿐인가(머리말 · 지시서 §1). 우리 편집기가 복사한 글(`data-pm-slice` · `data-block-*`)은 뜻 있는
 * HTML 이다 — 그 길은 지금 그대로다.
 */
export function isPlainShellHtml(html: string): boolean {
  if (html.trim() === '') return true
  if (/data-pm-slice|data-block/i.test(html)) return false
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  const tags = withoutComments.matchAll(/<\/?([a-zA-Z][\w-]*)/g)
  for (const match of tags) if (!SHELL_TAGS.has(match[1]!.toLowerCase())) return false
  return true
}

// ── 탭으로 나뉜 평문 → 표 ────────────────────────────────────────────

const cellRuns = (cell: string): RichTextRun[] => (cell === '' ? [] : splitText(cell).map((piece) => textRun(piece)))

/**
 * 두 줄 이상 · 줄마다 탭 수가 같고 1 이상이면 일반 표 블록(머리 줄 없음 — 스프레드시트의 첫 줄은 머리가 아니다). 모든 줄이 탭으로 시작하면
 * (들여 쓴 코드) 표가 아니다. 아니면 null.
 */
export function tabTableBlocks(text: string, newId: () => string): EditorBlock[] | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  if (lines.length < 2) return null
  const tabs = (line: string): number => line.split('\t').length - 1
  const width = tabs(lines[0]!)
  if (width < 1 || lines.some((line) => tabs(line) !== width)) return null
  if (lines.every((line) => line.startsWith('\t'))) return null
  const rows: EditorBlock[] = lines.map((line) => ({
    id: newId(),
    type: 'table_row',
    title: [],
    properties: { cells: line.split('\t').map(cellRuns) },
    format: {},
    children: [],
  }))
  return [{ id: newId(), type: 'table', title: [], properties: { has_column_header: false }, format: {}, children: rows }]
}
