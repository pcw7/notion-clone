// 공개 페이지 판정만 따로 — 검사가 부른다(HC-12). 화면은 `resolvePublicPageIn` 을 본문 읽기와 같은 트랜잭션에서 부른다.
import { withReadTransaction } from '../db/tx.ts'
import { resolvePublicPageIn, type PublicAccess } from '../publish/public-access.ts'

export async function resolvePublicPage(token: string, pageId?: string): Promise<PublicAccess> {
  return withReadTransaction((tx) => resolvePublicPageIn(tx, token, pageId))
}
