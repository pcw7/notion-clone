/**
 * 버튼 칸을 눌렀을 때(`button-cell.tsx`) — 누를 때만 받는다(템플릿 편집 화면의 첫 JS 예산 · DF-1). 결과 문구 모듈도 여기와 같이 온다(BD-5).
 */

import { ownWrites } from '@/lib/database/remote-cells'
import { buttonRunMessage } from './button-messages'
import * as api from './table-api'

export async function pressRowButton(workspaceId: string, rowId: string, propertyId: string) {
  // 이 탭이 바꾼 행이다 — 돌아온 델타가 그 칸들을 "남이 바꿨다"고 칠하지 않게(RT-4 · 보내기 전과 답을 받은 뒤)
  ownWrites.note(rowId)
  const pressed = await api.pressButton(workspaceId, rowId, propertyId)
  ownWrites.note(rowId)
  return pressed.ok ? buttonRunMessage(pressed.run) : buttonRunMessage(null, pressed.error)
}
