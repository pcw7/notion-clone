'use client'

/**
 * 열 머리 메뉴 · 속성 추가의 껍데기 (BD-4) — 단추만 서버가 그리고 하이드레이트도 곧바로 되며, 패널(`column-menu.tsx` · `add-column.tsx`)은
 * 별도 청크다. 템플릿(행 하나를 세로로)은 이 둘을 그리지 않으므로 그 화면의 첫 JS 에 싣지 않는다.
 *
 * `next/dynamic` 으로 감싸면 표 머리 전체가 청크를 기다려 하이드레이트된다 — e2e 가 그 틈에 누른 필터 · 내보내기가 사라졌다. 단추는 정적으로
 * 두고 몸만 지연한다. 몸은 연 채로(`defaultOpen`) 마운트되어 껍데기의 누름을 이어받고, 그 뒤로는 몸이 자기 단추를 그린다(같은 모양).
 *
 * 표가 마운트되면 곧바로 청크를 받는다. **받아 둔 뒤의 누름은 그 자리에서 몸을 그린다**(`React.lazy` 는 받아 둔 뒤에도 첫 렌더가 한 틱 늦다 —
 * e2e 가 누르고 곧바로 항목을 찾는 119 곳이 그 틱을 기다리지 않는다). 아직이면 같은 모양의 단추를 `Suspense` 의 fallback 으로 두고 기다린다.
 *
 * **어느 길인지는 누른 순간에 정하고 바꾸지 않는다(FX-19).** 전에는 렌더마다 골랐다 — 기다려서 연 몸이 다음 렌더(열이 붙어 표가 다시
 * 그려질 때)에 받아 둔 몸으로 바뀌며 새로 마운트되고(`defaultOpen`), 닫은 폼 · 메뉴가 다시 열려 표를 덮었다. 누름이 청크보다 먼저일 때만
 * 생겨 부하가 있는 전체 판에서만 가끔 드러났다(4c-1 — 다시 열린 "속성 추가" 폼이 상태 칸의 누름을 가로챘다).
 */

import { lazy, Suspense, useEffect, useState, type ComponentProps } from 'react'

import type { AddColumn as AddColumnBody } from './add-column'
import type { ColumnMenu as ColumnMenuBody } from './column-menu'

type MenuProps = ComponentProps<typeof ColumnMenuBody>
type AddProps = ComponentProps<typeof AddColumnBody>

let loadedMenu: typeof ColumnMenuBody | null = null
let loadedAdd: typeof AddColumnBody | null = null
const loadMenu = () =>
  import('./column-menu').then((m) => {
    loadedMenu = m.ColumnMenu
    return m
  })
const loadAdd = () =>
  import('./add-column').then((m) => {
    loadedAdd = m.AddColumn
    return m
  })
const MenuBody = lazy(() => loadMenu().then((m) => ({ default: m.ColumnMenu })))
const AddBody = lazy(() => loadAdd().then((m) => ({ default: m.AddColumn })))

/** 누른 순간의 길 — 받아 둔 몸을 그 자리에서(`loaded`) · 청크를 기다려(`lazy`). 한 번 정하면 그 껍데기가 사는 동안 바꾸지 않는다(FX-19). */
type Path = 'loaded' | 'lazy'

export function ColumnMenu(props: Omit<MenuProps, 'defaultOpen'>) {
  const [pressed, setPressed] = useState<Path | null>(null)
  useEffect(() => {
    void loadMenu()
  }, [])
  const trigger = (
    <span className="relative flex-none">
      <button
        type="button"
        aria-label={`${props.name} 속성 메뉴`}
        aria-expanded={pressed !== null}
        data-testid="db-column-menu"
        onClick={() => setPressed((now) => now ?? (loadedMenu !== null ? 'loaded' : 'lazy'))}
        className="rounded px-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        ⋯
      </button>
    </span>
  )
  if (pressed === null) return trigger
  if (pressed === 'loaded' && loadedMenu !== null) {
    const Loaded = loadedMenu
    return <Loaded {...props} defaultOpen />
  }
  return (
    <Suspense fallback={trigger}>
      <MenuBody {...props} defaultOpen />
    </Suspense>
  )
}

/** 열 머리 곁의 끼워 넣기 폼(HM-1) — 메뉴가 이미 열렸으므로 곧바로 선다. */
export function InsertColumn(props: Omit<AddProps, 'defaultOpen'>) {
  if (loadedAdd !== null) {
    const Loaded = loadedAdd
    return <Loaded {...props} defaultOpen />
  }
  return (
    <Suspense fallback={null}>
      <AddBody {...props} defaultOpen />
    </Suspense>
  )
}

export function AddColumn(props: Omit<AddProps, 'defaultOpen'>) {
  const [pressed, setPressed] = useState<Path | null>(null)
  useEffect(() => {
    void loadAdd()
  }, [])
  const trigger = (
    <div className="relative">
      <button
        type="button"
        data-testid="db-add-column"
        aria-label="속성 추가"
        aria-expanded={pressed !== null}
        title="속성 추가"
        onClick={() => setPressed((now) => now ?? (loadedAdd !== null ? 'loaded' : 'lazy'))}
        className="w-full rounded px-2 text-base text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        +
      </button>
    </div>
  )
  if (pressed === null) return trigger
  if (pressed === 'loaded' && loadedAdd !== null) {
    const Loaded = loadedAdd
    return <Loaded {...props} defaultOpen />
  }
  return (
    <Suspense fallback={trigger}>
      <AddBody {...props} defaultOpen />
    </Suspense>
  )
}
