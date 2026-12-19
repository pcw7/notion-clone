/**
 * 페이지 화면 — `/w/{workspaceId}/{pageId}`
 *
 * 경로 · 머리 단추 · 아이콘 · 제목 · 백링크 · 본문(협업 편집기) · 하위 페이지 목록.
 *
 * **데이터베이스 행도 여기서 연다**(8f-1 · F-16-07) — 행은 페이지다(C-3). 다른 것은 셋이다:
 *   · 경로는 조상 대신 그 행의 데이터베이스(`rowTrail`)
 *   · 제목의 정본은 제목 **셀**이다(`RowTitle` — `renamePage` 는 행을 거부한다)
 *   · 본문 위에 **속성 묶음** — 스키마 순서의 모든 속성을 세로로(`DatabaseTable variant="record"` — 템플릿 화면과 같은 모양 · 같은 함수).
 *     모듈 배치(어떤 속성을 어디에)는 데이터 소스의 것이고 본문은 행의 것이다(F-16-07). 숨기기 · 순서는 레이아웃(8f-2)
 * 행에 맞지 않는 머리 단추(공유 · 옮기기)는 세우지 않는다 — 행의 권한 · 자리는 데이터베이스가 정한다(§7). **내보내기는 세운다**(RX-1 — 읽는 일이라 권한 ·
 * 자리를 바꾸지 않는다 · 속성 줄이 본문 앞에 붙는다). **복제도 세운다**(DR-1):
 * 사본은 페이지 복제처럼 어딘가로 가는 것이 아니라 **같은 표의 원본 바로 뒤 행**이고(`duplicateRow` — 셀 · 본문 · 연결을 옮긴다), 그 권한도 데이터베이스가
 * 정한다(행을 만들 수 있는가 — `create_child`). 페이지 메뉴("···") 안의 줄 하나다.
 *
 * 몸(`PageContent`)은 데이터베이스 화면의 피크(8n-1 · F-02-20)와 함께 쓴다 — 여기는 세션 · 워크스페이스 밖의 사람 · id 해석만 한다.
 *
 * **본문 안의 표에서 연 행**(IB-4 · F-04-14)은 이 페이지 위의 피크다 — `?peek={행}`(가운데 보기면 `&pm=center` · `readPagePeek`). 창도 몸도 데이터베이스
 * 화면의 것 그대로다. 여닫아도 본문 편집기는 다시 서지 않는다 — 라우터는 쿼리만 다른 주소를 같은 화면으로 본다. 대신 본문 쪽도 서버가 다시 그린다.
 */

import { randomUUID } from 'node:crypto'
import { notFound } from 'next/navigation'

import { asBlockId } from '@/lib/ids'
import { requirePageVisitor } from '@/lib/auth/page-session'
import { outsiderNoAccessState } from '@/lib/permissions/access-request'
import { feedClock } from '@/lib/database/row-feed'
import { currentChangeCursor } from '@/lib/database/change-log'
import { readPagePeek } from '@/lib/database/open-pages'
import { RenderedChangeCursor } from '../db/[databaseId]/use-table-changes'
import { NoAccess } from './no-access-lazy'
import { PageContent } from './page-content'
import { PagePeek } from './page-peek-lazy'
import { PeekPageContent } from './peek-page-content'
import { NewestRender } from './return-trip'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'
import { DocumentTitle } from '../document-title'

export default async function PageView({ params, searchParams }: PageProps<'/w/[workspaceId]/[pageId]'>) {
  const { workspaceId, pageId: rawPageId } = await params
  // 읽기 전의 시각 — 행 페이지의 속성 묶음이 구독할 때 들고 가 그 사이의 레이아웃 변경을 메운다(#250)
  const renderedAt = feedClock()
  // 인박스의 접근 요청 줄은 공유 패널을 연 채로 온다(`?share=1` · 7e-1).
  const { share, peek, pm } = await searchParams

  const visitor = await requirePageVisitor(workspaceId)

  let pageId
  try {
    pageId = asBlockId(rawPageId)
  } catch {
    notFound()
  }

  // 워크스페이스 밖의 사람(7g-2) — 요청할 수 있는 페이지면(정책이 허락하고 · 살아 있는 페이지) 요청 화면, 아니면 404. 그 사람에게는
  // 이 워크스페이스의 아무것도 읽지 않는다(정본 §3.3 [보강] 접근 요청 ⑩ (b)).
  if ('outsider' in visitor) {
    const outsiderState = await outsiderNoAccessState(visitor.outsider, pageId)
    if (outsiderState === null) notFound()
    return (
      <>
        {/* 탭 제목(10d-7b) — 이름을 싣지 않는다 */}
        <DocumentTitle title={SCREEN_TITLES.noAccess} />
        <NoAccess workspaceId={workspaceId} pageId={pageId} requested={outsiderState.requested} outsider />
      </>
    )
  }
  // 같은 뜻의 변경 기록 커서(RT-1) — 몸을 읽기 전에 받는다. 행 페이지의 속성 묶음 · 본문의 인라인 표가 구독할 때 들고 간다
  const renderedCursor = await currentChangeCursor().catch(() => null)
  const peeked = readPagePeek({ peek, pm }, pageId)
  // 몸은 데이터베이스 화면의 피크와 함께 쓴다(8n-1 · `page-content.tsx`)
  return (
    <>
      <NewestRender render={randomUUID()}>
        <RenderedChangeCursor cursor={renderedCursor}>
          <PageContent ctx={visitor.member} workspaceId={workspaceId} pageId={pageId} shareOpen={share === '1'} renderedAt={renderedAt} frame="page" />
        </RenderedChangeCursor>
      </NewestRender>
      {peeked !== null && (
        <RenderedChangeCursor cursor={renderedCursor}>
          <PagePeek workspaceId={workspaceId} pageId={pageId} rowId={peeked.rowId} mode={peeked.mode}>
            {/* 다른 행으로 옮기면 새로 선다(`key`) · 볼 수 없으면 창 안에서 그렇다고 */}
            <PeekPageContent
              key={peeked.rowId}
              ctx={visitor.member}
              workspaceId={workspaceId}
              pageId={asBlockId(peeked.rowId)}
              shareOpen={false}
              renderedAt={renderedAt}
              frame="peek"
              trashHref={`/w/${workspaceId}/${pageId}`}
            />
          </PagePeek>
        </RenderedChangeCursor>
      )}
    </>
  )
}
