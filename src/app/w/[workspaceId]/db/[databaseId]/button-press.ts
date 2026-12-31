/**
 * 버튼 칸을 눌렀을 때(`button-cell.tsx`) — 누를 때만 받는다(템플릿 편집 화면의 첫 JS 예산 · DF-1). 결과 문구 모듈도 여기와 같이 온다(BD-5).
 */

import { ownWrites } from '@/lib/database/remote-cells'
import { confirmAndSend, type ConfirmHost } from './button-confirm'
import { buttonRunMessage } from './button-messages'
import { OPEN_BLOCKED_TEXT, openRunTarget } from './button-open'
import * as api from './table-api'

/**
 * 누르고(실행 전에 묻는 버튼이면 확인 창을 거쳐 · CQ-1), 열 것이 있으면 연다(BO-1). 새 탭이 막히면 `blockedUrl` 과 그렇다는 글을 준다.
 * 물음에서 취소하면 null — 아무 일도 없었다.
 */
export async function pressRowButton(workspaceId: string, rowId: string, propertyId: string, push: (href: string) => void, host: ConfirmHost) {
  const key = crypto.randomUUID()
  const pressed = await confirmAndSend(async (confirmed) => {
    // 이 탭이 바꾼 행이다 — 돌아온 델타가 그 칸들을 "남이 바꿨다"고 칠하지 않게(RT-4 · 보내기 전과 답을 받은 뒤)
    ownWrites.note(rowId)
    const answer = await api.pressButton(workspaceId, rowId, propertyId, key, confirmed)
    ownWrites.note(rowId)
    return answer
  }, host)
  if (pressed === null || pressed.confirm !== undefined) return null
  if (!pressed.ok) return buttonRunMessage(null, pressed.error)
  const blockedUrl = openRunTarget(workspaceId, pressed.run, push)
  return blockedUrl === null ? buttonRunMessage(pressed.run) : { text: OPEN_BLOCKED_TEXT, tone: 'warn' as const, blockedUrl }
}
