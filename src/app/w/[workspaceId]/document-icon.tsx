'use client'

/**
 * 탭 아이콘 — 내용의 아이콘 (플랫폼 잔여 IC-1 · F-02-05 · F-12-13 · 정본 §3.1 [보강 IC-1])
 *
 * `DocumentTitle`(10d-7b)과 **같은 길**이다 — 화면이 이미 읽은 아이콘으로 브라우저에서 쓴다. `generateMetadata` 로 하지 않는다(같은
 * 까닭: Next 16 이 보이는 링크마다 메타데이터를 미리 받는다 · §3.3-448). 첫 HTML 의 아이콘은 앱의 기본 아이콘이다.
 *
 * 제목과 다른 점 셋.
 *   · **떠날 때도 되돌린다** — 제목은 다음 화면이 저마다 이름을 쓰지만, 아이콘이 없는 화면은 아무것도 쓰지 않는다. 앞 페이지의 아이콘이
 *     남으면 안 되므로, 쓰는 차례가 비면(또는 쓰는 것의 아이콘이 없으면) 우리가 단 `<link>` 를 걷어 기본 아이콘이 다시 선다
 *   · 기본 아이콘(Next 가 넣은 `<link rel="icon">`)은 건드리지 않는다 — React 가 쥔 노드다. 우리 `<link>` 를 **맨 뒤에** 달고(브라우저는
 *     뒤의 것 · SVG 를 고른다) 걷으면 기본이 그대로 남는다
 *   · 지켜보는 것은 `head` 의 자식 변화다 — Next 가 아이콘 `<link>` 를 다시 넣어 우리 것이 뒤로 밀리면 다시 맨 뒤로 보낸다. 바꿀 것이 없으면
 *     손대지 않으므로(이미 맨 뒤 · 같은 값) 우리 손이 알림을 다시 불러도 끝없이 돌지 않는다(반사실 B 의 교훈)
 *
 * 쓰는 것은 나중에 선 하나뿐이다(제목과 같다). 이미지가 안 불러지면 브라우저가 기본 그림을 보인다 — 깨진 그림을 대신 그리는 사이드바와 달리
 * 탭은 사전 확인을 하지 않는다(그림을 두 번 받게 된다).
 */

import { useLayoutEffect } from 'react'
import { useParams } from 'next/navigation'

import type { PageIcon } from '@/lib/block/page-icon'
import { tabIconLink, type TabIconLink } from '@/lib/nav/tab-icon'

const MARK = 'data-document-icon'

/** 탭 아이콘을 쥔 차례 — 마지막 것만 쓴다. `wanted` 가 null 이면 기본 아이콘. */
const owners: { readonly wanted: TabIconLink | null }[] = []

/** 아이콘 `<link>` 모두(기본 · 우리 것) — 우리 것이 맨 뒤인가를 본다. */
const ICON_LINKS = 'link[rel~="icon"]'

function ours(): HTMLLinkElement | null {
  return document.head.querySelector<HTMLLinkElement>(`link[${MARK}]`)
}

/** 쓰는 차례의 아이콘을 `head` 에 맞춘다. 이미 맞으면 아무것도 건드리지 않는다. */
function settle(): void {
  const wanted = owners.at(-1)?.wanted ?? null
  const link = ours()
  if (wanted === null) {
    link?.remove()
    return
  }
  const last = [...document.head.querySelectorAll(ICON_LINKS)].at(-1)
  if (
    link !== null &&
    link === last &&
    link.getAttribute('href') === wanted.href &&
    link.getAttribute('type') === (wanted.type ?? null) &&
    link.getAttribute('sizes') === (wanted.sizes ?? null) &&
    link.getAttribute('referrerpolicy') === (wanted.referrerPolicy ?? null)
  )
    return
  const el = link ?? document.createElement('link')
  el.setAttribute('rel', 'icon')
  el.setAttribute(MARK, '')
  for (const [name, value] of [
    ['href', wanted.href],
    ['type', wanted.type],
    ['sizes', wanted.sizes],
    ['referrerpolicy', wanted.referrerPolicy],
  ] as const) {
    if (value === undefined) el.removeAttribute(name)
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  if (el !== last) document.head.append(el)
}

export function DocumentIcon({ icon }: { icon: PageIcon | null }) {
  const params = useParams()
  const workspaceId = typeof params?.workspaceId === 'string' ? params.workspaceId : null
  const wanted = tabIconLink(icon, workspaceId)
  const key = JSON.stringify(wanted)
  useLayoutEffect(() => {
    const owner = { wanted: key === 'null' ? null : (JSON.parse(key) as TabIconLink) }
    owners.push(owner)
    settle()
    const observer = new MutationObserver(() => {
      if (owners.at(-1) === owner) settle()
    })
    observer.observe(document.head, { childList: true })
    return () => {
      observer.disconnect()
      owners.splice(owners.indexOf(owner), 1)
      settle()
    }
  }, [key])
  return null
}
