/**
 * 공개 화면 — 루트(`/p/{token}`)와 하위(`/p/{token}/{pageId}`)가 함께 쓴다 (게시 · 공유 6a-2a · F-06-08 · F-17-11). 사이트 주소
 * (`/s/{주소}/{슬러그}` — 6c-1)도 같은 화면이다 — 읽기만 다르다(`readSitePage`).
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강] 공개 화면 · [정정] 웹 게시 ③
 *
 * 판정과 읽기는 `readPublicPage` 하나다(세션 없음). 메타데이터와 화면이 같은 요청에서 두 번 읽지 않게 `cache` 로 묶는다.
 *   · 열 수 없으면 404 — 이유를 말하지 않는다
 *   · 만료면 안내 화면(색인 제외)
 *   · 암호가 있고 아직 열지 않았으면 암호 화면(색인 제외 · UL-1 — `public-locked.tsx`)
 *   · 색인은 링크의 설정을 따르고(기본 noindex) · AI 크롤러를 막으면 `noai, noimageai` · 주소가 자격이므로 referrer 를 보내지 않는다
 *   · 연 페이지의 익명 조회를 남긴다(조회 분석 VA-1 · 정본 §3.8 [보강 VA-0] ⑧ — `recorded`)
 */

import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { cache, type ReactNode } from 'react'

import { recordPublicPageView } from '@/lib/analytics/page-view'
import { VISITOR_COOKIE } from '@/lib/analytics/visitor'
import { COVER_FALLBACK_BACKGROUND, coverBackground, pageCoverKey } from '@/lib/block/page-cover'

import { readPublicPage, readSitePage, type PublicRead } from '@/lib/publish/public-read'
import type { WindowQuery } from '@/lib/publish/public-window'
import { publicTitle } from '@/lib/nav/screen-title'
import { duplicateScreenPath } from '@/lib/publish/duplicate-path'
import { requestUnlocks } from '@/lib/publish/request-unlocks'
import { LOCKED_TITLE } from './locked-messages'
import { PublicExpired } from './public-expired'
import { PublicLocked } from './public-locked'
import { Blocks, PublicOutline, RichText, Trail, UNTITLED, publicFileHref, publicOutlineEntries, titleText } from './public-blocks'
import { PublicRowPropertiesView, PublicTableView } from './public-table'
import { PublicImageViewer } from './public-image-viewer'

// 날짜 창(PV-2 · `?m=` · `?from=`)과 뷰 탭(PV-4 · `?v=` — 쉼표로 이은 낱말)은 낱말로 받는다 — `cache` 는 인자의 동일성으로 묶는다
const splitV = (v: string | undefined): readonly string[] => (v === undefined || v === '' ? [] : v.split(','))
const joinV =(win: WindowQuery): string => (win.v ?? []).join(',')

// 연 표시(UL-1)는 안에서 읽는다 — 인자로 넘기면 `cache` 가 요청마다 새 객체로 보고 두 번 읽는다
export const loadPublicPage = cache(
  async (token: string, pageId?: string, m?: string | null, from?: string | null, v?: string): Promise<PublicRead> =>
    readPublicPage(token, await requestUnlocks(), pageId, m === undefined && from === undefined && !v ? {} : { window: { m, from, v: splitV(v) } }),
)
export const loadSitePage = cache(
  async (domain: string, slug: string, pageId?: string, m?: string | null, from?: string | null, v?: string): Promise<PublicRead> =>
    readSitePage(domain, slug, await requestUnlocks(), pageId, { m, from, v: splitV(v) }),
)

/** 메타 robots 의 값 — 링크의 설정(정본 [보강] 공개 화면 ⑥). */
export function robotsOf(read: PublicRead): string {
  if (!read.ok) return 'noindex, nofollow'
  const base = read.value.target.robots === 'index' ? 'index, follow' : 'noindex, nofollow'
  return read.value.target.aiCrawler === 'deny' ? `${base}, noai, noimageai` : base
}

export async function publicMetadata(token: string, pageId?: string, win: WindowQuery = {}): Promise<Metadata> {
  return metadataOf(await loadPublicPage(token, pageId, win.m, win.from, joinV(win)))
}

export async function siteMetadata(domain: string, slug: string, pageId?: string, win: WindowQuery = {}): Promise<Metadata> {
  return metadataOf(await loadSitePage(domain, slug, pageId, win.m, win.from, joinV(win)))
}

function metadataOf(read: PublicRead): Metadata {
  // 암호 화면(UL-1) — 페이지의 것을 싣지 않는다. referrer 는 `same-origin` 이다: `no-referrer` 면 같은 출처의 폼 POST 에도 `Origin: null` 이
  // 가서 출처 검사가 막는다(신고 화면과 같은 까닭)
  if (!read.ok && read.reason === 'locked') return { title: publicTitle(LOCKED_TITLE), robots: 'noindex, nofollow', referrer: 'same-origin' }
  return {
    // 쓴 사람의 글이다 — 앱의 제목 틀을 씌우지 않는다(10d-7a)
    title: publicTitle(read.ok ? titleText(read.value.title) : read.reason === 'expired' ? '만료된 링크' : '없는 페이지'),
    robots: robotsOf(read),
    referrer: 'no-referrer',
  }
}

/** `notice` 는 주소의 `?unlock=` — 암호 화면이 지난 시도의 결과를 말한다(UL-1). */
type ScreenProps = { pageId?: string; win?: WindowQuery; notice?: string | string[] }

const under = (base: string, pageId: string | undefined): string => (pageId === undefined ? base : `${base}/${pageId}`)

export async function PublicPage({ token, pageId, win = {}, notice }: ScreenProps & { token: string }): Promise<ReactNode> {
  const read = await recorded(await loadPublicPage(token, pageId, win.m, win.from, joinV(win)))
  return <PublicView read={read} back={under(`/p/${token}`, pageId)} notice={notice} />
}

export async function SitePage({ domain, slug, pageId, win = {}, notice }: ScreenProps & { domain: string; slug: string }): Promise<ReactNode> {
  const read = await recorded(await loadSitePage(domain, slug, pageId, win.m, win.from, joinV(win)))
  return <PublicView read={read} back={under(`/s/${domain}/${slug}`, pageId)} notice={notice} />
}

/**
 * 연 공개 페이지의 익명 조회(조회 분석 VA-1 · 정본 §3.8 [보강 VA-0] ⑧) — 화면에서만(메타데이터는 아니다). 로그인해 있어도 익명이다(세션을
 * 읽지 않는다). 방문자 쿠키는 proxy 가 만들어 이 요청에도 실었다 — 없으면 이 조회만의 새 방문자. 게이트 · 겹침은 `recordPublicPageView`.
 */
async function recorded(read: PublicRead): Promise<PublicRead> {
  if (read.ok) await recordPublicPageView(read.value.target, (await cookies()).get(VISITOR_COOKIE)?.value)
  return read
}

function PublicView({ read, back, notice }: { read: PublicRead; back: string; notice: string | string[] | undefined }): ReactNode {
  if (!read.ok) {
    if (read.reason === 'expired') return <PublicExpired />
    if (read.reason === 'locked') return <PublicLocked token={read.token} back={back} notice={notice} />
    notFound()
  }
  const view = read.value
  const untitled = titleText(view.title) === UNTITLED
  const cover = view.cover
  const outline = publicOutlineEntries(view)
  const trail = view.target.chain.length > 1
  const duplicable = view.allowDuplicate
  return (
    // 폭의 기준 틀(FW-1) — 본문 안의 "전체 폭" 데이터베이스가 이 폭에서 양옆 여백만 남긴다(`public.css`). 사이드바가 없는 화면이라 창 폭이다
    <div className="pub-scope">
    {/* 떠 있는 목차(TOC-1) — 맨 위에 두어야 sticky 가 페이지 전체에서 듣는다 */}
    {outline.length > 0 && <PublicOutline view={view} entries={outline} />}
    {/* 커버(PC-4 · 정본 §3.4 [보강 PC-4]) — 본문 칸(768px) 밖의 전체 폭 배너. 내장은 CSS · 주소는 그 주소 · 올린 이미지는 공개 파일 경로(블록 id 로 연다).
        referrer 를 보내지 않는다 · 위치는 앱과 같은 object-position. */}
    {cover !== null && (
      <div
        className="pub-cover"
        data-testid="public-cover"
        data-page-cover={pageCoverKey(cover)}
        style={{ background: cover.type === 'gallery' ? coverBackground(cover) : COVER_FALLBACK_BACKGROUND }}
      >
        {cover.type !== 'gallery' && (
          // eslint-disable-next-line @next/next/no-img-element -- 공개 화면은 최적화 경로를 거치지 않는다(바깥 주소 · 토큰 경로)
          <img
            alt=""
            referrerPolicy="no-referrer"
            src={cover.type === 'external' ? cover.url : publicFileHref(view, view.target.pageId, 'cover')}
            style={{ objectPosition: `center ${view.coverPosition * 100}%` }}
          />
        )}
      </div>
    )}
    <main
      className={cover === null ? 'pub-page' : 'pub-page pub-page-covered'}
      // 페이지의 모습(PL-2) — 앱과 같은 data 속성 · 서체는 editor.css 의 규칙 · 작은 글씨 · 전체 폭은 public.css
      data-page-font={view.appearance.font === 'default' ? undefined : view.appearance.font}
      data-page-small-text={view.appearance.smallText ? '' : undefined}
      data-page-full-width={view.appearance.fullWidth ? '' : undefined}
 data-testid="public-page" data-page-id={view.target.pageId}>
      {(trail || duplicable) && (
        // 이동 경로와 복제 링크가 한 줄(DU-2)
        <div className="pub-top" data-trail={trail ? '' : undefined}>
          {trail && (
            <nav className="pub-trail" aria-label="이동 경로" data-testid="public-trail">
              <Trail view={view} />
            </nav>
          )}
          {duplicable && (
            <a
              className="pub-duplicate-link"
              // 신고 링크와 같은 규칙 — 토큰 경로다(사이트 주소로 열었어도)
              href={duplicateScreenPath(view.token, view.target.pageId, view.target.rootId)}
              rel="nofollow"
              data-testid="public-duplicate-link"
            >
              복제
            </a>
          )}
        </div>
      )}
      {view.icon?.type === 'emoji' && <div className="pub-icon" aria-hidden="true">{view.icon.emoji}</div>}
      {view.icon !== null && view.icon.type !== 'emoji' && (
        // eslint-disable-next-line @next/next/no-img-element -- 공개 화면은 최적화 경로를 거치지 않는다(바깥 주소 · 토큰 경로)
        <img
          className="pub-icon-image"
          data-testid="public-icon-image"
          alt=""
          referrerPolicy="no-referrer"
          src={view.icon.type === 'external' ? view.icon.url : publicFileHref(view, view.target.pageId, 'icon')}
        />
      )}
      <h1 className="pub-title" data-testid="public-title">
        {untitled ? UNTITLED : <RichText runs={view.title} view={view} blockId={view.target.pageId} />}
      </h1>
      {/* 데이터베이스 설명(DD-1) — 평문 그대로(글자로만 그린다). 없으면 자리도 없다 */}
      {view.table !== null && view.databaseDescriptions.has(view.target.pageId) && (
        <p className="pub-db-description" data-testid="public-db-description">
          {view.databaseDescriptions.get(view.target.pageId)}
        </p>
      )}
      {/* 데이터베이스의 행이면 제목 아래에 속성 묶음(6a-2c-2) */}
      {view.rowProperties !== null && <PublicRowPropertiesView properties={view.rowProperties} view={view} />}
      {/* 게시된 데이터베이스는 본문 대신 표(6a-2c-2 · 정본 [보강] 공개 화면 ⑩) */}
      {view.table !== null ? (
        <PublicTableView table={view.table} view={view} />
      ) : (
        <article className="pub-body" data-testid="public-body">
          <Blocks blocks={view.doc.blocks} view={view} />
        </article>
      )}
      <PublicImageViewer />
      {/* 신고(6b-1b · F-17-08) — 공개 화면에만 있다(앱 안에는 없다 · 17) */}
      <footer className="pub-footer">
        <a
          // 신고는 토큰 경로 그대로다(사이트 주소로 열었어도 — 정본 [보강] 사이트 주소 ⑤)
          href={view.target.pageId === view.target.rootId ? `/p/${view.token}/report` : `/p/${view.token}/report?page=${view.target.pageId}`}
          rel="nofollow"
          data-testid="public-report-link"
        >
          이 페이지 신고
        </a>
      </footer>
    </main>
    </div>
  )
}
