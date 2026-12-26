/**
 * 페이지의 경로를 읽는 한 곳 — 페이지 화면과 `/trail` API 가 같은 함수를 지난다 (ST-5 · F-07-16 · F-01-16)
 *
 * 정본: 00-canonical-data-model.md [보강 ST-4] 끝 "ST-5" · [보강 ST-1] ⑧
 *
 * **권한 필터를 두 벌 두지 않는다**(ST-4 의 `loadSidebarLive` 와 같다). 볼 수 있는 조상만(`listAncestors`) · 못 여는 데이터베이스는
 * 서지 않는다(`readRowPage`) · teamspace 는 멤버에게만(`getTeamspace`) — 거르는 일은 그 읽기들이 하고, 여기는 줄로 묶기만 한다.
 *
 *   · `composePageTrail`  이미 읽은 값으로 줄을 만든다 — 페이지 화면이 다른 읽기와 병렬로 읽은 값을 그대로 넘긴다(직렬이 되지 않는다)
 *   · `loadPageTrail`     API 용 — 스스로 읽는다. 볼 수 없는 페이지면 null(404 — 존재를 새지 않는다)
 */

import { getPage, listAncestors, type PageDetail, type PageSummary } from './page.ts'
import { breadcrumbTrail, databaseTrail, rowTrail, templateTrail, type BreadcrumbTrail } from './breadcrumb.ts'
import { getDatabase, listDatabaseAncestors } from '../database/database.ts'
import { openTemplateOfDatabase } from '../database/template.ts'
import { readRowPage, type RowPage } from '../database/row-page.ts'
import { getTeamspace } from '../workspace/teamspace.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { isUuid, type BlockId } from '../ids.ts'

type TrailTeamspace = { readonly id: string; readonly name: string; readonly icon: string | null } | null

/**
 * breadcrumb 의 teamspace(7c-2) — 루트 페이지의 부모다. 루트가 보이지 않으면(따로 공유받은 하위 페이지) 모른다.
 * 이 id 로 `getTeamspace` 를 읽는다(멤버가 아니면 그 결과가 ok 가 아니다).
 */
export function trailTeamspaceId(page: Pick<PageDetail, 'teamspaceId'>, ancestors: readonly Pick<PageSummary, 'teamspaceId'>[]): string | null {
  return page.teamspaceId ?? ancestors[0]?.teamspaceId ?? null
}

/**
 * 읽은 값으로 줄을 만든다. 행이면 그 행의 데이터베이스가 부모 자리다(8f-1) · 인라인 데이터베이스면 그 위에 데이터베이스가 놓인
 * 페이지들(I-4c). `teamspace` 는 **멤버일 때만** 준다.
 */
export function composePageTrail(input: {
  readonly workspaceId: string
  readonly page: PageDetail
  readonly ancestors: readonly PageSummary[]
  readonly rowPage: RowPage | null
  readonly teamspace: TrailTeamspace
}): BreadcrumbTrail {
  const { workspaceId, page, ancestors, rowPage, teamspace } = input
  return rowPage !== null
    ? rowTrail({
        workspaceId,
        // 못 여는 데이터베이스는 경로에 세우지 않는다(6f-2b-2)
        database: rowPage.databaseOpenable ? { id: rowPage.databaseId, name: rowPage.databaseName, icon: rowPage.databaseIcon } : null,
        row: { id: page.id, title: rowPage.row.title, icon: page.icon },
        ancestors,
      })
    : breadcrumbTrail({ workspaceId, teamspace, ancestors, page })
}

/** 멤버일 때만 teamspace 를 세운다 — 그 링크(teamspace 화면)는 멤버가 아니면 404 다(`getTeamspace`). */
export async function readTrailTeamspace(ctx: SessionContext, teamspaceId: string | null): Promise<TrailTeamspace> {
  if (teamspaceId === null) return null
  const found = await getTeamspace(ctx, teamspaceId)
  return found.ok ? { id: found.value.id, name: found.value.name, icon: found.value.icon } : null
}

/**
 * 데이터베이스 화면의 경로 (ST-6) — 워크스페이스 · 그 데이터베이스가 놓인 페이지들(볼 수 있는 것만) · 이 데이터베이스.
 * 데이터베이스 화면은 같은 읽기(`getDatabase` · `listDatabaseAncestors`)를 이미 하고 같은 `databaseTrail` 로 묶는다 — 이 함수는 API 용으로 그 둘을
 * 스스로 읽는다(화면의 읽기는 늘지도 직렬이 되지도 않는다). 볼 수 없는 데이터베이스면 null(404).
 */
export async function loadDatabaseTrail(ctx: SessionContext, databaseId: string): Promise<BreadcrumbTrail | null> {
  if (!isUuid(databaseId)) return null
  const database = await getDatabase(ctx, databaseId)
  if (!database.ok) return null
  const ancestors = await listDatabaseAncestors(ctx, databaseId)
  return databaseTrail({
    workspaceId: ctx.workspaceId,
    ancestors,
    database: { id: databaseId, name: database.value.name, icon: database.value.icon, description: database.value.description },
  })
}

/**
 * 템플릿 편집 화면의 경로 (ST-6) — 워크스페이스 · 그 데이터베이스 · 템플릿. 화면과 **같은 문**(`openTemplateOfDatabase`)을 지난다:
 * 표를 보는 사람만 · 이 데이터베이스에 붙은 소스의 살아 있는 템플릿만. 하나라도 어긋나면 null(404).
 */
export async function loadTemplateTrail(ctx: SessionContext, databaseId: string, templateId: string): Promise<BreadcrumbTrail | null> {
  if (!isUuid(databaseId) || !isUuid(templateId)) return null
  const database = await getDatabase(ctx, databaseId)
  if (!database.ok) return null
  const opened = await openTemplateOfDatabase(ctx, database.value, templateId)
  if (opened === null) return null
  return templateTrail({
    workspaceId: ctx.workspaceId,
    database: { id: databaseId, name: database.value.name, icon: database.value.icon },
    templateId: opened.template.id,
  })
}

/** 이 사람이 지금 보는 경로 — 이 페이지를 볼 수 없으면(없다 · 지웠다 · 권한이 없다) null. */
export async function loadPageTrail(ctx: SessionContext, pageId: BlockId): Promise<BreadcrumbTrail | null> {
  const page = await getPage(ctx, pageId)
  if (page === null) return null
  const [ancestors, rowPage] = await Promise.all([listAncestors(ctx, page), readRowPage(ctx, page.id)])
  const teamspace = await readTrailTeamspace(ctx, trailTeamspaceId(page, ancestors))
  return composePageTrail({ workspaceId: ctx.workspaceId, page, ancestors, rowPage, teamspace })
}
