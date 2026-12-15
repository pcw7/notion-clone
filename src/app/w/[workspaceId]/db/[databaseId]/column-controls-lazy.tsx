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

export function ColumnMenu(props: Omit<MenuProps, 'defaultOpen'>) {
  const [pressed, setPressed] = useState(false)
  useEffect(() => {
    void loadMenu()
  }, [])
  const trigger = (
    <span className="relative flex-none">
      <button
        type="button"
        aria-label={`${props.name} 속성 메뉴`}
        aria-expanded={pressed}
        data-testid="db-column-menu"
        onClick={() => setPressed(true)}
        className="rounded px-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        ⋯
      </button>
    </span>
  )
  if (!pressed) return trigger
  if (loadedMenu !== null) {
    const Loaded = loadedMenu
    return <Loaded {...props} defaultOpen />
  }
  return (
    <Suspense fallback={trigger}>
      <MenuBody {...props} defaultOpen />
    </Suspense>
  )
}

export function AddColumn(props: Omit<AddProps, 'defaultOpen'>) {
  const [pressed, setPressed] = useState(false)
  useEffect(() => {
    void loadAdd()
  }, [])
  const trigger = (
    <div className="relative">
      <button
        type="button"
        data-testid="db-add-column"
        aria-label="속성 추가"
        aria-expanded={pressed}
        title="속성 추가"
        onClick={() => setPressed(true)}
        className="w-full rounded px-2 text-base text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        +
      </button>
    </div>
  )
  if (!pressed) return trigger
  if (loadedAdd !== null) {
    const Loaded = loadedAdd
    return <Loaded {...props} defaultOpen />
  }
  return (
    <Suspense fallback={trigger}>
      <AddBody {...props} defaultOpen />
    </Suspense>
  )
}
