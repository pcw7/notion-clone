/**
 * 코멘트 입력칸의 ProseMirror 스키마와 런 ↔ 문서 변환 — CF-1 (순수 모듈 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 CF-1]
 *
 * 인라인(글자 · 멘션 · 수식)과 마크(서식 · 색 · 링크)는 **본문 스키마의 spec 을 그대로** 가져다 쓴다(제안 마크는 뺀다). 다른 것은
 *
 *   · 문서가 `line+` 이다 — 저장은 줄을 `\n` 으로 이은 런 배열이다.
 *   · 줄바꿈 글자의 서식은 뒤 줄의 `br` 에 적는다(없으면 앞뒤 글자에 함께 있는 서식) — 고치기만 해서는 런이 바뀌지 않는다.
 *   · 멘션 노드의 `label` 은 화면에 보이는 이름일 뿐이다(런에 싣지 않는다).
 *   · 붙여넣기가 링크 · 색 · 멘션을 잃지 않게 `parseDOM` 을 더한다.
 *
 * ⚠ 첫 JS 에 들이지 않는다 — 늦게 받는 코멘트 패널 · 창만 부른다.
 */

import { Mark, Schema, type MarkSpec, type Node as PmNode, type NodeSpec } from '@tiptap/pm/model'

import {
  DEFAULT_ANNOTATIONS,
  isColor,
  mentionTarget,
  sameAnnotations,
  splitText,
  textRun,
  type Annotations,
  type MentionTarget,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import { isSafeLinkUrl } from '../contracts/link-url.ts'
import { createInlineAtom } from '../editor/atom-marks.ts'
import { attrString } from '../editor/attr-read.ts'
import { dateChip, localDateString } from '../editor/date-mention.ts'
import { customEmojiIdOf, customEmojiText, type EmojiLabel } from '../editor/mention-label.ts'
import { inlineToRuns, runsToInline } from '../editor/pm-adapter.ts'
import { canonicalizeRuns } from '../editor/rich-text-ops.ts'
import { blockSchema, EQUATION_NODE, MENTION_NODE, SUGGESTION_DELETE_MARK, SUGGESTION_FORMAT_MARK, SUGGESTION_INSERT_MARK } from '../editor/schema.ts'
import { mentionLabel } from './comment-draft.ts'

/** 멘션 런을 글로 적을 때 필요한 지금 이름들. */
export type MentionNames = {
  readonly nameOf: (target: MentionTarget) => string | null
  readonly emojiOf?: (id: string) => EmojiLabel | null | undefined
}

/** 멘션 런이 화면에 보이는 글 — 사람 · 페이지 · 그룹은 `@이름`, 날짜는 본문의 칩과 같은 글, 커스텀 이모지는 `:이름:`. */
export function mentionText(run: RichTextRun, names: MentionNames): string {
  const target = mentionTarget(run)
  if (target !== null) return mentionLabel(names.nameOf(target), target.kind)
  const emojiId = customEmojiIdOf(run.mention)
  if (emojiId !== null) return customEmojiText(names.emojiOf?.(emojiId))
  if ((run.mention as { type?: unknown } | undefined)?.type === 'date') return dateChip(run.mention, run.plain_text, localDateString()).text
  return run.plain_text || '@'
}

const DATA_MENTION = 'data-comment-mention'
const DATA_EQUATION = 'data-comment-equation'

const inline = blockSchema.spec.nodes

const mentionSpec: NodeSpec = {
  ...inline.get(MENTION_NODE)!,
  attrs: { ...inline.get(MENTION_NODE)!.attrs, label: { default: '' } },
  toDOM: (node) => [
    'span',
    {
      class: 'blk-mention',
      'data-testid': 'comment-field-mention',
      [DATA_MENTION]: JSON.stringify({ mention: node.attrs.mention, reminder: node.attrs.reminder, label: node.attrs.label }),
    },
    attrString(node, 'label'),
  ],
  parseDOM: [
    {
      tag: `span[${DATA_MENTION}]`,
      getAttrs: (dom: HTMLElement) => {
        try {
          const read = JSON.parse(dom.getAttribute(DATA_MENTION) ?? '') as { mention?: { type?: unknown }; reminder?: unknown; label?: unknown }
          if (typeof read.mention?.type !== 'string') return false
          return { mention: read.mention, reminder: read.reminder ?? null, label: typeof read.label === 'string' ? read.label : '' }
        } catch {
          return false
        }
      },
    },
  ],
}

const equationSpec: NodeSpec = {
  ...inline.get(EQUATION_NODE)!,
  toDOM: (node) => ['span', { class: 'blk-equation', [DATA_EQUATION]: attrString(node, 'expression') }, attrString(node, 'expression')],
  parseDOM: [{ tag: `span[${DATA_EQUATION}]`, getAttrs: (dom: HTMLElement) => ({ expression: dom.getAttribute(DATA_EQUATION) ?? '' }) }],
}

const bodyMarks = blockSchema.spec.marks
  .remove(SUGGESTION_INSERT_MARK)
  .remove(SUGGESTION_DELETE_MARK)
  .remove(SUGGESTION_FORMAT_MARK)

const linkSpec: MarkSpec = {
  ...bodyMarks.get('link')!,
  parseDOM: [
    {
      tag: 'a[href]',
      getAttrs: (dom: HTMLElement) => {
        const href = dom.getAttribute('href') ?? ''
        return href !== '' && isSafeLinkUrl(href) ? { href } : false
      },
    },
  ],
}

const colorSpec: MarkSpec = {
  ...bodyMarks.get('color')!,
  parseDOM: [
    {
      tag: 'span.blk-color[data-color]',
      getAttrs: (dom: HTMLElement) => {
        const color = dom.getAttribute('data-color')
        return isColor(color) ? { color } : false
      },
    },
  ],
}

export const commentSchema = new Schema({
  nodes: {
    doc: { content: 'line+' },
    line: {
      content: 'inline*',
      // 이 줄 앞의 줄바꿈 글자가 가졌던 서식 · 링크(머리말)
      attrs: { br: { default: null } },
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    text: inline.get('text')!,
    [MENTION_NODE]: mentionSpec,
    [EQUATION_NODE]: equationSpec,
  },
  marks: bodyMarks.update('link', linkSpec).update('color', colorSpec),
})

type Break = { readonly annotations: Annotations; readonly link: string | null }

/** 저장된 런 → 입력칸의 문서. */
export function runsToCommentDoc(runs: readonly RichTextRun[], names: MentionNames): PmNode {
  const lines: { br: Break | null; runs: RichTextRun[] }[] = [{ br: null, runs: [] }]
  for (const run of runs) {
    if (run.type !== 'text') {
      lines.at(-1)!.runs.push(run)
      continue
    }
    const link = run.text?.link?.url ?? null
    ;(run.text?.content ?? '').split('\n').forEach((content, i) => {
      if (i > 0) lines.push({ br: { annotations: { ...DEFAULT_ANNOTATIONS, ...run.annotations }, link }, runs: [] })
      if (content !== '') lines.at(-1)!.runs.push({ ...run, text: { content, link: run.text?.link ?? null }, plain_text: content })
    })
  }
  return commentSchema.nodes.doc.create(
    null,
    lines.map((line) => {
      const nodes = runsToInline(line.runs, commentSchema)
      let atom = 0
      const mentions = line.runs.filter((r) => r.type === 'mention')
      const named = nodes.map((node) => {
        if (node.type.name !== MENTION_NODE) return node
        const run = mentions[atom++]!
        return createInlineAtom(node.type, { ...node.attrs, label: mentionText(run, names) }, node.marks)
      })
      return commentSchema.nodes.line.create({ br: line.br }, named)
    }),
  )
}

const newline = (br: Break): RichTextRun => ({
  ...textRun('\n', br.annotations),
  href: br.link,
  text: { content: '\n', link: br.link === null ? null : { url: br.link } },
})

/** 앞뒤 글자에 함께 있는 서식 — 새로 친 줄바꿈의 서식이다(그래야 굵은 두 줄이 런 하나다). */
function sharedBreak(before: RichTextRun | undefined, after: RichTextRun | undefined): Break {
  if (before?.type !== 'text' || after?.type !== 'text') return { annotations: DEFAULT_ANNOTATIONS, link: null }
  const link = before.text?.link?.url ?? null
  return {
    annotations: sameAnnotations(before.annotations, after.annotations) ? before.annotations : DEFAULT_ANNOTATIONS,
    link: (after.text?.link?.url ?? null) === link ? link : null,
  }
}

/** 입력칸의 문서 → 저장할 런. */
export function commentDocToRuns(doc: PmNode): RichTextRun[] {
  const out: RichTextRun[] = []
  doc.forEach((line, _offset, index) => {
    const runs = inlineToRuns(line.content)
    if (index > 0) {
      const br = line.attrs.br as Break | null
      // 빈 줄이 이어지면 앞은 그 줄바꿈이고 뒤는 다음 줄의 첫 런이다
      out.push(newline(br ?? sharedBreak(out.at(-1), runs[0])))
    }
    out.push(...runs)
  })
  return canonicalizeRuns(out)
}

/** 빈 코멘트인가 — 서버의 `empty` 규칙과 같다(멘션 · 수식만 든 것은 비어 있지 않다). */
export function isBlankRuns(runs: readonly RichTextRun[]): boolean {
  return runs.every((run) => run.type === 'text' && (run.text?.content ?? '').trim() === '')
}

/** 앞뒤의 공백 · 빈 줄을 뗀다(본문의 코멘트 창 — 전의 `draft.trim()`). */
export function trimRuns(runs: readonly RichTextRun[]): RichTextRun[] {
  const out = [...runs]
  const cut = (index: number, trim: (text: string) => string): boolean => {
    const run = out[index]
    if (run?.type !== 'text') return false
    const content = trim(run.text?.content ?? '')
    if (content === '') {
      out.splice(index, 1)
      return true
    }
    out[index] = { ...run, plain_text: content, text: { content, link: run.text?.link ?? null } }
    return false
  }
  while (out.length > 0 && cut(0, (text) => text.trimStart()));
  while (out.length > 0 && cut(out.length - 1, (text) => text.trimEnd()));
  return out
}

/** 받은 글(붙여넣은 평문)을 줄로 — 빈 줄을 지운다거나 합치지 않는다. */
export function plainTextLines(text: string, marks: readonly Mark[] = []): PmNode[] {
  return text.split(/\r\n?|\n/).map((content) =>
    commentSchema.nodes.line.create(
      null,
      splitText(content).map((piece) => commentSchema.text(piece, marks)),
    ),
  )
}
