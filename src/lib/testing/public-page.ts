// 검사가 부르는 공개 읽기(HC-12). 화면은 `resolvePublicPageIn` 을 본문 읽기와 같은 트랜잭션에서 부른다.
//
// 암호(UL-1)가 생기며 제품 코드의 공개 읽기는 연 표시(`Unlocks`)를 **뺄 수 없는 인자**로 받는다. 암호가 주제가 아닌 검사는
// 여기의 "아무것도 열지 않은 방문자" 를 쓴다 — 암호를 보는 검사는 제품 함수를 직접 부른다.
import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction } from '../db/tx.ts'
import { submitReport as submitReportAs, type ReportInput, type ReportResult } from '../moderation/report.ts'
import { duplicatePublicResponse as duplicateResponseAs } from '../publish/duplicate-public-http.ts'
import { duplicatePublicPage as duplicatePageAs, type DuplicatePublicResult } from '../publish/duplicate-public.ts'
import { resolvePublicPageIn, type PublicAccess } from '../publish/public-access.ts'
import { publicBlockFileResponse as blockResponseAs, publicEmojiFileResponse as emojiResponseAs } from '../publish/public-file-response.ts'
import { readPublicBlockFile as readBlockFileAs, type PublicFile, type PublicFileKind } from '../publish/public-file.ts'
import { readPublicPage as readPageAs, readSitePage as readSiteAs, type PublicRead } from '../publish/public-read.ts'
import { NO_UNLOCK, type Unlocks } from '../publish/public-unlock.ts'

type ReadOptions = Parameters<typeof readPageAs>[3]
type SiteWindow = Parameters<typeof readSiteAs>[4]

export async function resolvePublicPage(token: string, pageId?: string, unlocks: Unlocks = NO_UNLOCK): Promise<PublicAccess> {
  return withReadTransaction((tx) => resolvePublicPageIn(tx, token, unlocks, pageId))
}

export function readPublicPage(token: string, pageId?: string, options?: ReadOptions): Promise<PublicRead> {
  return readPageAs(token, NO_UNLOCK, pageId, options)
}

export function readSitePage(domain: string, slug: string, pageId?: string, window?: SiteWindow): Promise<PublicRead> {
  return readSiteAs(domain, slug, NO_UNLOCK, pageId, window)
}

export function readPublicBlockFile(token: string, blockId: string, kind: PublicFileKind, propertyId?: string): Promise<PublicFile | null> {
  return readBlockFileAs(token, NO_UNLOCK, blockId, kind, propertyId)
}

export function publicBlockFileResponse(token: string, blockId: string, kind: PublicFileKind, propertyId?: string, request?: Request): Promise<Response> {
  return blockResponseAs(token, NO_UNLOCK, blockId, kind, propertyId, request)
}

export function publicEmojiFileResponse(token: string, blockId: string, emojiId: string): Promise<Response> {
  return emojiResponseAs(token, NO_UNLOCK, blockId, emojiId)
}

export function duplicatePublicPage(ctx: SessionContext, input: { readonly token: string; readonly pageId?: string }): Promise<DuplicatePublicResult> {
  return duplicatePageAs(ctx, { ...input, unlocks: NO_UNLOCK })
}

export function duplicatePublicResponse(ctx: SessionContext, request: Request): Promise<Response> {
  return duplicateResponseAs(ctx, request, NO_UNLOCK)
}

export function submitReport(input: Omit<ReportInput, 'unlocks'>): Promise<ReportResult> {
  return submitReportAs({ ...input, unlocks: NO_UNLOCK })
}
