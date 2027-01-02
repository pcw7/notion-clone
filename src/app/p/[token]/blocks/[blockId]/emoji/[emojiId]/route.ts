/**
 * GET /p/[token]/blocks/[blockId]/emoji/[emojiId] — 공개 화면의 인라인 커스텀 이모지 그림 (인접 제품 7c-3c · F-13-16)
 *
 * 세션이 없다 — 블록 id 로 연다(이모지 id 만으로 열지 않는다). 그 블록이 든 페이지가 이 토큰으로 열리고, 그 블록의 제목에 그 이모지가
 * 지금 있고, 이모지가 살아 있을 때만 준다 — 판정은 `publish/public-file.ts` 의 `findPublicEmojiFile`(정본 §3.4 [보강] 커스텀 이모지 ⑨).
 * 열 수 없으면 이유 없이 404. 응답 머리는 공개 파일(`../[kind]`)과 같다 — S3 드라이버면 판정 뒤에 서명 URL 로 302(R2-2).
 */

import { publicEmojiFileResponse } from '@/lib/publish/public-file-response'
import { requestUnlocks } from '@/lib/publish/request-unlocks'

export async function GET(_request: Request, ctx: RouteContext<'/p/[token]/blocks/[blockId]/emoji/[emojiId]'>): Promise<Response> {
  const { token, blockId, emojiId } = await ctx.params
  return publicEmojiFileResponse(token, await requestUnlocks(), blockId, emojiId)
}
