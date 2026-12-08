/**
 * blockId 스탬프 플러그인
 *
 * `blockContainer.blockId` 의 스키마 default 는 빈 문자열 센티널이다
 * (`schema.ts` 주석: ProseMirror 는 필수 위치의 노드가 인자 없이 생성 가능해야
 * 하고, `default` 는 고정값이라 uuid 팩토리를 넣을 수 없다).
 *
 * 그래서 **노드가 생기는 즉시 id 를 찍는 자리**가 필요하다. 이 플러그인이 그것이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 중복도 함께 고친다 — 이게 더 중요하다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 빈 id 는 `validateDoc` 이 거부하므로 서버까지 새 나가도 눈에 보인다.
 * 반면 **중복 id** 는 더 조용하다. 블록을 복사해 붙이면(F-01-10) 붙은 블록이
 * 원본과 같은 `blockId` 를 갖는데, 그 문서를 저장하면
 *
 *   - `validateDoc` 이 "문서에 두 번 나타납니다"로 거부하거나
 *   - (검증을 우회하면) 프로젝터가 한 행에 두 번 써서 **블록 하나가 사라진다**
 *
 * 붙여넣기는 흔한 조작이므로 여기서 잡는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 왜 appendTransaction 인가
 * ──────────────────────────────────────────────────────────────────────
 *
 * `filterTransaction` 으로 막으면 사용자의 조작이 취소된다. 여기서 필요한 것은
 * 거부가 아니라 **보정**이다. `appendTransaction` 은 원래 트랜잭션 **뒤에**
 * 붙으므로 사용자 조작을 그대로 살리면서 id 만 채운다.
 *
 * **되돌리기 기록을 끄지 않는다**(한때 `addToHistory: false` 를 줬다). "id 를 찍은 것이 undo 스택에 따로 쌓이면 Cmd+Z 를 두 번
 * 눌러야 한다"고 적었는데 사실이 아니었다 — ProseMirror history 는 appendTransaction 이 붙인 트랜잭션을 원래 편집과 같은 항목으로
 * 묶어, 기록하든 끄든 붙여넣기 한 번이 되돌리기 한 번이다(진단 · `create-editor.test.ts`). 반대로 협업 편집기에서는 끄면 **붙여넣기
 * 전체가 되돌리기에서 빠졌다** — y-prosemirror 는 한 상태 갱신에서 마지막으로 적용된 트랜잭션의 `addToHistory` 로 그 갱신 전체의
 * 기록 여부를 정한다(HANDOFF §3.2-15 ④ 가 걱정한 것 · `collab/collab-editor.test.ts`). `atom-marks.ts` 와 같은 이유다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'

import { BUTTON_TYPE, withCopiedFrom } from '../block/button.ts'
import { attrRecord, attrString } from './attr-read.ts'
import { newBlockId } from './pm-adapter.ts'
import { TABLE_ROW_NODE } from './schema.ts'

export const blockIdPluginKey = new PluginKey('blockId')

/** id 를 진 노드 → 그 attr. 표의 행(Phase 2 1d)은 블록이지만 컨테이너가 아니다 — 같은 이름 공간이다(행 id 와 블록 id 가 겹치면 안 된다). */
const ID_ATTR: Readonly<Record<string, string>> = { blockContainer: 'blockId', [TABLE_ROW_NODE]: 'rowId' }

/** `copiedFrom` — 겹친 id 를 새로 받는 **버튼 블록**이면 옛 id(BB-1 · 서버가 그 표시로 액션을 복사한다). 비어 있던 id 에는 없다. */
type Fix = { pos: number; id: string; attr: string; copiedFrom?: string }

/**
 * 비었거나 중복된 blockId 를 찾는다.
 *
 * 문서 순서상 **처음 나온 id 가 원본**이고 뒤에 나온 같은 id 가 새 id 를 받는다.
 * 위에서 아래로 붙여넣는 방향과 일치해서, 붙여넣은 쪽이 새 id 를 받는다.
 */
export function findBlockIdFixes(doc: PmNode): Fix[] {
  const fixes: Fix[] = []
  const seen = new Set<string>()

  doc.descendants((node, pos) => {
    const attr = ID_ATTR[node.type.name]
    if (attr === undefined) return !node.isTextblock
    // 남이 보낸 attr 이다(AT-1) — 글이 아니면 빈 센티널(새 id 를 받는다). `String()` 은 `{"toString":1}` 에 던진다
    const id = attrString(node, attr)
    if (id === '' || seen.has(id)) {
      const head = node.type.name === 'blockContainer' ? node.firstChild : null
      fixes.push({ pos, id: newBlockId(), attr, ...(id !== '' && head?.type.name === BUTTON_TYPE ? { copiedFrom: id } : {}) })
    } else {
      seen.add(id)
    }
    return true
  })

  return fixes
}

export function blockIdPlugin(): Plugin {
  return new Plugin({
    key: blockIdPluginKey,
    appendTransaction: (transactions, _oldState, newState) => {
      if (!transactions.some((t) => t.docChanged)) return null

      const fixes = findBlockIdFixes(newState.doc)
      if (fixes.length === 0) return null

      const tr = newState.tr
      for (const fix of fixes) {
        const node = tr.doc.nodeAt(fix.pos)
        if (!node || ID_ATTR[node.type.name] !== fix.attr) continue
        tr.setNodeMarkup(fix.pos, undefined, { ...node.attrs, [fix.attr]: fix.id })
        // 속(내용) 노드의 attrs 만 바꾸므로 위치가 밀리지 않는다.
        const head = fix.copiedFrom === undefined ? null : tr.doc.nodeAt(fix.pos + 1)
        if (fix.copiedFrom !== undefined && head?.type.name === BUTTON_TYPE) {
          tr.setNodeMarkup(fix.pos + 1, undefined, { ...head.attrs, props: withCopiedFrom(attrRecord(head, 'props') as Record<string, unknown>, fix.copiedFrom) })
        }
      }
      // attrs 만 바꾸므로 위치가 밀리지 않는다 — 매핑이 필요 없다.
      return tr
    },
  })
}
