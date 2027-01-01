/**
 * 프로필 발견 가능성 — 이메일로 찾은 사람의 이름 · 사진을 알려 줘도 되는가 (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] · 14-auth-accounts.md F-14-15 *"내 이메일을 아는 사람에게 내 이름·사진을
 *       보여줄지"* · 노션 *"Profile discoverability — off: hidden from people with your email; people already in the same workspace can
 *       still see your profile"*
 *
 * 보여도 되는 것 = 그 사람이 발견을 켰거나(`"user".discoverable_by_email` — 기본 켬) · **보는 사람과 지금 함께 쓰는 워크스페이스가 하나라도
 * 있다**(둘 다 활동 중인 멤버십 — 역할은 묻지 않는다 · 게스트도 · 지운 워크스페이스는 아니다) · 자기 자신. 아니면 부르는 쪽은 그 주소를
 * **아무의 것도 아닌 주소와 똑같이** 다룬다(응답 · 남는 행 · 메일이 같다 — 계정이 있다는 것조차 드러나지 않게).
 *
 * 주소로 사람을 찾는 자리(`resolveUserByEmail` 의 부르는 쪽) 중 결과가 남에게 보이는 곳이 이것을 묻는다 — 지금은 페이지의 이메일 공유
 * (`workspace/guest.ts`). 워크스페이스 초대는 원래 계정이 있든 없든 같은 답이고("이미 멤버"는 함께 쓰는 사람에게만 나온다), 수락 · 별칭
 * 더하기는 자기 주소의 일이다.
 */

import { liveMemberSql } from '../auth/member-live.ts'
import type { Tx } from '../db/tx.ts'

export async function profileVisibleToIn(tx: Tx, userId: string, viewerId: string): Promise<boolean> {
  if (userId === viewerId) return true
  const row = await tx.queryMaybe<{ visible: boolean }>(
    `SELECT u.discoverable_by_email OR EXISTS (
              SELECT 1 FROM workspace_member mine
                JOIN workspace_member theirs ON theirs.workspace_id = mine.workspace_id AND theirs.user_id = $1 AND ${liveMemberSql('theirs')}
                JOIN workspace w ON w.id = mine.workspace_id AND w.deleted_at IS NULL
               WHERE mine.user_id = $2 AND ${liveMemberSql('mine')}) AS visible
       FROM "user" u
      WHERE u.id = $1`,
    [userId, viewerId],
  )
  return row?.visible === true
}
