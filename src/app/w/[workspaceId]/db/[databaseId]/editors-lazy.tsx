'use client'

/**
 * 속성 편집기의 지연 로드 (BX-2) — 칸을 편집하기 시작할 때·메뉴를 열 때만 받는다.
 * 읽기 전용 표시(cell-view)는 그대로 먼저 오고, 편집기·고르개는 첫 사용에 받는다 — 행 페이지의 첫 JS 예산을 쓰지 않는다.
 */

import dynamic from 'next/dynamic'

import { lazyPart } from '../../lazy-part'

export const SelectEditorLazy = dynamic(() => import('./select-editor').then((m) => m.SelectEditor))
export const FilesEditorLazy = dynamic(() => import('./files-editor').then((m) => m.FilesEditor))
export const PlaceEditorLazy = dynamic(() => import('./place-editor').then((m) => m.PlaceEditor))
export const RelationEditorLazy = dynamic(() => import('./relation-editor').then((m) => m.RelationEditor))
export const FormulaEditFormLazy = dynamic(() => import('./formula-editor').then((m) => m.FormulaEditForm))
// 속성 추가의 수식 칸(BD-2) — "수식" 유형을 고른 뒤에야 선다
export const FormulaEditorLazy = dynamic(() => import('./formula-editor').then((m) => m.FormulaEditor))
export const ButtonEditFormLazy = dynamic(() => import('./button-editor').then((m) => m.ButtonEditForm))
export const RollupSourceEditorLazy = dynamic(() => import('./rollup-source-editor').then((m) => m.RollupSourceEditor))
// 사람 고르개(BD-2) — 칸을 편집할 때만 선다(템플릿 · 행 페이지의 첫 JS 에서 뺀다)
export const PeopleEditorLazy = dynamic(() => import('./people-editor').then((m) => m.PeopleEditor))
// 카드에서 속성 고치기(EC-1) — 카드의 연필을 처음 누를 때만 선다(레코드 = 표를 끌어온다 · 보드 · 갤러리의 첫 JS 에서 뺀다)
export const CardEditPopoverLazy = dynamic(() => import('./card-edit-popover').then((m) => m.CardEditPopover))
// 연필에 마우스를 올리면 미리 받는다 — 누르는 순간의 지연을 줄인다(첫 JS 예산 밖)
export const preloadCardEdit = () => void import('./card-edit-popover')
// 숫자 형식 고르개(NF-1) — 속성 메뉴 · "속성" 패널에서 처음 열 때 받는다
export const NumberFormatPickerLazy = dynamic(() => import('./number-format-picker').then((m) => m.NumberFormatPicker))
// "보이기" 고르개(NG-1 — 막대 · 고리) — 위와 같다
export const ShowAsPickerLazy = dynamic(() => import('./show-as-picker').then((m) => m.ShowAsPicker))
// 막대 · 고리(NG-1) — 게이지가 있는 칸이 있는 화면만 받는다
export const GaugeLazy = dynamic(() => import('./gauge-view').then((m) => m.Gauge))
// 설명(DD-1) — 말풍선은 ⓘ 를 처음 열 때, 입력칸은 고치기를 열 때 받는다. `ssr: false` 는 기다림의 경계다 — 없으면 받는 동안 화면의 급한 갱신이
// 모두 멈춰, 그사이 다른 칸에 친 글이 옛 값으로 되돌아간다(말풍선은 마우스가 스치기만 해도 받는다)
export const PropertyTooltipLazy = lazyPart(() => import('./property-tooltip').then((m) => m.PropertyTooltip))
export const PropertyDescriptionFormLazy = dynamic(() => import('./description-editor').then((m) => m.PropertyDescriptionForm), { ssr: false })
export const DatabaseDescriptionEditorLazy = dynamic(() => import('./description-editor').then((m) => m.DatabaseDescriptionEditor), { ssr: false })
// 날짜 형식 고르개(DF-1) — 위와 같다
export const DateFormatPickerLazy = dynamic(() => import('./date-format-picker').then((m) => m.DateFormatPicker))
// 형식을 고른 날짜 칸 · 시각의 글(DF-1) — 그런 칸이 있는 화면만 받는다(기본 모양은 `cell-view.tsx` 의 평문 길)
export const DateTextLazy = dynamic(() => import('./date-text').then((m) => m.DateText))
export const AutoTimeTextLazy = dynamic(() => import('./date-text').then((m) => m.AutoTimeText))
// 고르개를 열면 미리 받는다 — 처음 고른 순간 칸이 비었다가 차는 것을 막는다
export const preloadDateText = () => void import('./date-text')
// 종의 메뉴 — 종을 누를 때만 선다(마우스를 올리면 미리 받는다)
export const ReminderMenuLazy = dynamic(() => import('./reminder-menu').then((m) => m.ReminderMenu))
export const preloadReminderMenu = () => void import('./reminder-menu')
// AI 자동 채우기의 설정 · 모든 행 채우기(AF-1) — 속성 메뉴에서 그 항목을 열 때만 선다
export const AutofillPanelLazy = dynamic(() => import('./autofill-panel').then((m) => m.AutofillPanel))
