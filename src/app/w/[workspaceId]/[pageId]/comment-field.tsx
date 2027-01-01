'use client'

/**
 * 코멘트 입력칸 — CM-1 · CF-1 (작은 ProseMirror 편집기 + `@` 멘션)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 CF-1]
 *
 * 주고받는 값은 저장 모양(`RichTextRun[]`) 그대로다 — 문서 ↔ 런은 `comment-schema.ts`. 편집기는 마운트에 한 번 만들고, 밖에서 값이 갈렸을
 * 때만(보낸 뒤 비우기) 문서를 새로 넣는다. `Mod+Enter` 는 입력칸을 담은 `<form>` 을 보낸다(단추와 같은 길).
 *
 * 키는 ProseMirror 의 keymap 이 받는다(Mod 키를 직접 견주지 않는다). 후보 목록(`comment-mention-menu.tsx`)은 `@` 를 처음 쳤을 때 받는다.
 *
 * 파일(CA-1)은 붙여넣기 · 끌어 놓기 · 단추가 모두 `files`(`comment-attachments.tsx`)로 가고, 이 칸에서 난 일은 여기서 끝난다.
 * ⚠ 이 파일은 늦게 받는 코멘트 패널 · 창만 부른다 — 페이지 화면의 첫 JS 에 들이지 않는다.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { baseKeymap, toggleMark } from '@tiptap/pm/commands'
import { history, redo, undo } from '@tiptap/pm/history'
import { inputRules, undoInputRule } from '@tiptap/pm/inputrules'
import { keymap } from '@tiptap/pm/keymap'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { commentDocToRuns, commentSchema, mentionText, plainTextLines, runsToCommentDoc, type MentionNames } from '@/lib/comment/comment-schema'
import { groupMentionRun, pageMentionRun, userMentionRun, type RichTextRun } from '@/lib/contracts/rich-text'
import { isSafeLinkUrl } from '@/lib/contracts/link-url'
import { attrString } from '@/lib/editor/attr-read'
import { createInlineAtom } from '@/lib/editor/atom-marks'
import { normalizeLinkInput } from '@/lib/editor/format-toolbar'
import { markInputRules } from '@/lib/editor/input-rules'
import { linkRangeAt } from '@/lib/editor/link-range'
import { runsToInline } from '@/lib/editor/pm-adapter'
import { lazyPart } from '../lazy-part'
import type { MentionKeyHandler, PickedCandidate } from './comment-mention-menu'
import { CommentFilePicker, type CommentFilesHandle } from './comment-attachments'

// 글을 치다가 뜬다 — 받는 동안 입력칸이 멈추면 앞에 친 글이 사라진다(FX-24)
const CommentMentionMenu = lazyPart(() => import('./comment-mention-menu').then((m) => m.default))

/** 캐럿 앞의 `@조각` — 단어 시작의 `@` 뒤, 공백 · `@` · 원자(U+FFFC)가 나오기 전까지. */
const TRIGGER = /(?:^|\s)@([^\s@\uFFFC]*)$/

/** 고른 글에 붙이면 링크가 되는 것 — 공백 없는 `http(s)://` 주소 하나. */
const PASTED_URL = /^https?:\/\/\S+$/i

const NO_NAMES: MentionNames = { nameOf: () => null }

/** 고른 멘션의 이름(id → 이름) — 입력칸이 다시 서도(탭을 오간 뒤 남은 글) 이름을 보인다. 런에는 이름이 없다. */
const pickedNames = new Map<string, string>()

const LINK_ERRORS = { scheme: 'http · https · mailto 주소만 걸 수 있습니다.', too_long: '주소가 너무 깁니다.' } as const

type Trigger = { readonly start: number; readonly query: string }

function triggerOf(state: EditorState): Trigger | null {
  const { selection } = state
  if (!selection.empty) return null
  const { $from } = selection
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC')
  const m = TRIGGER.exec(before)
  return m === null ? null : { start: $from.pos - m[1]!.length - 1, query: m[1]! }
}

/** Enter — 줄을 가른다. 새 줄의 줄바꿈에는 적어 둔 서식이 없다(앞뒤 글을 잇는다 — `comment-schema.ts`). */
const splitLine: Command = (state, dispatch) => {
  const tr = state.tr.deleteSelection()
  tr.split(tr.selection.from, 1, [{ type: commentSchema.nodes.line!, attrs: { br: null } }])
  dispatch?.(tr.scrollIntoView())
  return true
}

/** 고른 글(또는 캐럿이 든 링크)의 자리 — 링크를 걸 데가 없으면 null. */
function linkTarget(state: EditorState): { from: number; to: number; href: string } | null {
  const { from, to, empty } = state.selection
  if (!empty) {
    const mark = commentSchema.marks.link!.isInSet(state.doc.nodeAt(from)?.marks ?? [])
    return { from, to, href: typeof mark?.attrs.href === 'string' ? mark.attrs.href : '' }
  }
  const range = linkRangeAt(state.doc, from)
  return range === null ? null : { from: range.from, to: range.to, href: range.href }
}

export function CommentField({
  workspaceId,
  ariaLabel,
  value,
  onChange,
  placeholder,
  autoFocus = false,
  names = NO_NAMES,
  files,
}: {
  workspaceId: string
  /** 붙일 파일 — 부르는 쪽이 `useCommentFiles` 로 쥔다(보낼 때 id 를 싣는다). */
  files: CommentFilesHandle
  ariaLabel: string
  value: readonly RichTextRun[]
  onChange: (next: RichTextRun[]) => void
  placeholder?: string
  autoFocus?: boolean
  /** 저장된 멘션을 다시 열 때(고치기) 보일 이름. */
  names?: MentionNames
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const keysRef = useRef<MentionKeyHandler | null>(null)
  /** 입력칸이 지금 들고 있는 값 — 이것과 다른 `value` 가 오면 문서를 새로 넣는다. */
  const heldRef = useRef(value)
  /** Esc 로 닫은 `@` 의 자리 — 그 자리에서는 다시 뜨지 않는다. */
  const dismissedRef = useRef(-1)
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [link, setLink] = useState<{ from: number; to: number; raw: string; error: string | null } | null>(null)
  /** 파일을 이 칸 위로 끌어 왔다. */
  const [over, setOver] = useState(false)
  const latest = useRef({ ariaLabel, placeholder, onChange, names, value, trigger, addFiles: files.add })
  useLayoutEffect(() => {
    latest.current = { ariaLabel, placeholder, onChange, names, value, trigger, addFiles: files.add }
  })
  const bindKeys = useCallback((handler: MentionKeyHandler | null) => {
    keysRef.current = handler
  }, [])

  const liveQuery = useCallback((): string | null => {
    const now = viewRef.current === null ? null : triggerOf(viewRef.current.state)
    return now !== null && now.start !== dismissedRef.current ? now.query : null
  }, [])

  const newState = useCallback((runs: readonly RichTextRun[]): EditorState => {
    const { nameOf, emojiOf } = latest.current.names
    const doc = runsToCommentDoc(runs, { nameOf: (t) => nameOf(t) ?? pickedNames.get(t.id) ?? null, emojiOf })
    const mark = commentSchema.marks
    return EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
      plugins: [
        inputRules({ rules: markInputRules() }),
        history(),
        keymap({
          'Mod-Enter': (_state, _dispatch, view) => {
            view?.dom.closest('form')?.requestSubmit()
            return true
          },
          Enter: splitLine,
          'Shift-Enter': splitLine,
          Backspace: undoInputRule,
          'Mod-z': undo,
          'Mod-y': redo,
          'Mod-Shift-z': redo,
          'Mod-b': toggleMark(mark.bold!),
          'Mod-i': toggleMark(mark.italic!),
          'Mod-u': toggleMark(mark.underline!),
          'Mod-Shift-s': toggleMark(mark.strikethrough!),
          'Mod-e': toggleMark(mark.code!),
          'Mod-k': (state) => {
            const target = linkTarget(state)
            if (target === null) return false
            setLink({ from: target.from, to: target.to, raw: target.href, error: null })
            return true
          },
        }),
        keymap(baseKeymap),
      ],
    })
  }, [])

  useLayoutEffect(() => {
    const host = hostRef.current
    if (host === null) return
    const view: EditorView = new EditorView(host, {
      state: newState(latest.current.value),
      attributes: (state) => ({
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': latest.current.ariaLabel,
        'data-testid': 'comment-field',
        'data-placeholder': latest.current.placeholder ?? '',
        'data-empty': String(state.doc.childCount === 1 && state.doc.firstChild!.childCount === 0),
        // 캐럿만 링크 안에 있을 때의 `Mod+K` 는 이 칸의 것이다 — 검색 창이 비켜 선다(`search-overlay.tsx`)
        'data-caret-link': String(state.selection.empty && linkRangeAt(state.doc, state.selection.from) !== null),
        class: 'comment-editor comment-rich',
      }),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr))
        if (tr.docChanged) {
          if (dismissedRef.current >= 0) dismissedRef.current = tr.mapping.map(dismissedRef.current)
          const runs = commentDocToRuns(view.state.doc)
          heldRef.current = runs
          latest.current.onChange(runs)
          setLink(null)
        }
        const next = triggerOf(view.state)
        if (next === null) dismissedRef.current = -1
        const shown = next !== null && next.start !== dismissedRef.current ? next : null
        setTrigger((prev) => (prev?.start === shown?.start && prev?.query === shown?.query ? prev : shown))
      },
      handleKeyDown(_view, e) {
        // 한글 조합 중의 키는 조합의 것이다 — Enter 로 후보가 골라지면 글자가 반쯤 남는다.
        if (e.isComposing || e.keyCode === 229) return false
        // Mod 가 낀 Enter 는 보내기다 — 후보 고르기가 가로채지 않는다
        if (latest.current.trigger === null || e.ctrlKey || e.metaKey) return false
        return keysRef.current?.(e) ?? false
      },
      handlePaste(current, event) {
        const data = event.clipboardData
        if (data === null) return false
        const text = data.getData('text/plain').trim()
        // 글 없이 그림 · 파일만이면 붙일 파일이다(CA-1)
        if (text === '' && data.files.length > 0) {
          event.stopPropagation()
          latest.current.addFiles([...data.files])
          return true
        }
        if (!PASTED_URL.test(text) || !isSafeLinkUrl(text)) return false
        const { from, to, empty, $from } = current.state.selection
        const mark = commentSchema.marks.link!.create({ href: text })
        const tr = current.state.tr
        if (empty) tr.replaceSelectionWith(commentSchema.text(text, mark.addToSet($from.marks())), false)
        else tr.removeMark(from, to, commentSchema.marks.link!).addMark(from, to, mark)
        current.dispatch(tr.scrollIntoView())
        return true
      },
      // 파일은 편집기가 읽지 않는다 — 바깥 칸의 `onDrop` 이 받는다
      handleDrop: (_view, event) => (event.dataTransfer?.files.length ?? 0) > 0,
      // 평문은 줄마다 한 줄 — 기본 동작은 빈 줄을 합친다
      clipboardTextParser: (text, $context) => new Slice(Fragment.from(plainTextLines(text, $context.marks())), 1, 1),
      clipboardTextSerializer: (slice) =>
        slice.content.textBetween(0, slice.content.size, '\n', (leaf) => attrString(leaf, 'label') || attrString(leaf, 'expression')),
      handleDOMEvents: {
        blur: () => {
          setTrigger(null)
          return false
        },
      },
    })
    viewRef.current = view
    heldRef.current = latest.current.value
    if (autoFocus) view.focus()
    return () => {
      viewRef.current = null
      view.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 편집기는 마운트에 하나다(`autoFocus` 는 처음 한 번)
  }, [newState])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (view === null || value === heldRef.current) return
    heldRef.current = value
    view.updateState(newState(value))
    setTrigger(null)
    setLink(null)
  }, [value, newState])

  // 이름 · 자리 글이 바뀌면 속성을 다시 그린다
  useEffect(() => {
    viewRef.current?.setProps({})
  }, [ariaLabel, placeholder])

  const pick = (c: PickedCandidate): void => {
    const view = viewRef.current
    if (trigger === null || view === null) return
    const { state } = view
    const marks = state.doc.resolve(trigger.start + 1).marks().filter((m) => m.type !== commentSchema.marks.link)
    const run = c.kind === 'user' ? userMentionRun(c.id) : c.kind === 'group' ? groupMentionRun(c.id) : pageMentionRun(c.id)
    const [node] = runsToInline([run], commentSchema)
    pickedNames.set(c.id, c.label)
    const label = mentionText(run, { nameOf: () => c.label })
    const mention = createInlineAtom(node!.type, { ...node!.attrs, label }, marks)
    const tr = state.tr.replaceWith(trigger.start, state.selection.from, [mention, commentSchema.text(' ', marks)])
    tr.setSelection(TextSelection.create(tr.doc, trigger.start + 2))
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  const applyLink = (): void => {
    const view = viewRef.current
    if (view === null || link === null) return
    const result = normalizeLinkInput(link.raw)
    if (!result.ok) return setLink({ ...link, error: LINK_ERRORS[result.reason] })
    const type = commentSchema.marks.link!
    const tr = view.state.tr.removeMark(link.from, link.to, type)
    if (result.href !== null) tr.addMark(link.from, link.to, type.create({ href: result.href }))
    view.dispatch(tr)
    setLink(null)
    view.focus()
  }

  return (
    <div
      className={`flex flex-col gap-1 ${over ? 'rounded outline-2 outline-blue-500' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        files.add([...e.dataTransfer.files])
      }}
    >
      <div ref={hostRef} />
      {link !== null && (
        <>
          <input
            aria-label="링크 주소"
            data-testid="comment-link-input"
            autoFocus
            value={link.raw}
            placeholder="주소를 넣고 Enter — 비우면 링크를 뗍니다"
            onChange={(e) => setLink({ ...link, raw: e.target.value, error: null })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault() // 바깥 form 을 보내지 않는다
              e.stopPropagation() // 패널의 Esc(닫기)까지 가지 않게
              if (e.key === 'Enter') return applyLink()
              setLink(null)
              viewRef.current?.focus()
            }}
            className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-xs dark:border-neutral-700"
          />
          {link.error !== null && (
            <p role="alert" data-testid="comment-link-error" className="text-xs text-red-600 dark:text-red-400">
              {link.error}
            </p>
          )}
        </>
      )}
      {trigger !== null && (
        <CommentMentionMenu
          workspaceId={workspaceId}
          query={trigger.query}
          onPick={pick}
          onClose={() => {
            dismissedRef.current = trigger.start
            setTrigger(null)
          }}
          bindKeys={bindKeys}
          live={liveQuery}
        />
      )}
      <CommentFilePicker workspaceId={workspaceId} files={files} />
    </div>
  )
}
