/**
 * 설정 화면 — 설정 정보구조 8g-1조각 (F-17-12)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강] 설정 정보구조
 *       17-ops-governance.md F-17-12 *"좌측 네비가 3개 그룹으로 나뉜다: 내 계정 / 이 워크스페이스 / 조직(해당 시)"* · *"각 항목 행은
 *       [라벨 / 설명 / 컨트롤 / 상태 배지]"*
 *
 * 화면의 모든 것이 레지스트리에서 나온다 — 왼쪽 내비(`visibleSettingGroups` — 보이는 항목이나 패널이 있는 절만), 오른쪽 항목
 * (`readSettings` — 보이는 것만 · 값 · 고칠 수 있는가 · 요금제가 막는가), 읽기 전용의 안내(`editorsNote` · 요금제면 그 안내), 항목 뒤의 패널(`visiblePanels` — 사람 ·
 * 내보내기 · 8g-2). 이 파일에 항목의 이름이나 역할 판정을 적지 않는다. 지금은 내 계정 · 워크스페이스 두 묶음이다(조직은 조직 기능이
 * 생길 때 — 정본 ③). 절은 `?s=` 로 고른다.
 */

import { Fragment } from 'react'
import type { Metadata } from 'next'

import { requirePageSession } from '@/lib/auth/page-session'
import { editorsNote, settingDefinition, visibleSettingGroups } from '@/lib/settings/registry'
import { visiblePanels } from '@/lib/settings/panels'
import { readSettings } from '@/lib/settings/settings'
import { SettingPanelView } from './setting-panel'
import { SettingRow } from './setting-row'
import { SettingsNav } from './settings-nav'
import { LanguageRow } from './language-row'
import { TimeZoneRow } from './time-zone-row'
import { SETTING_PLAN_NOTE } from './settings-messages'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'

// 화면 제목(10d-7a · F-12-13) — 루트의 틀이 `… · notion-clone` 을 붙인다
export const metadata: Metadata = { title: SCREEN_TITLES.settings }

export default async function SettingsPage({ params, searchParams }: PageProps<'/w/[workspaceId]/settings'>) {
  const { workspaceId } = await params
  const ctx = await requirePageSession(workspaceId)
  const { s } = await searchParams

  const panels = visiblePanels(ctx)
  const groups = visibleSettingGroups(
    ctx.role,
    panels.map((panel) => panel.section),
  )
  const sections = groups.flatMap((group) => group.sections)
  // 계정의 절은 누구에게나 보이므로 첫 절이 늘 있다. 모르거나 볼 수 없는 절이면 첫 절이다.
  const current = sections.find((section) => section.id === s) ?? sections[0]!
  const items = (await readSettings(ctx)).filter((item) => item.section === current.id)
  const sectionPanels = panels.filter((panel) => panel.section === current.id)

  return (
    // 좁은 화면(lg 미만 · SV-1)은 세로로 쌓는다. 사이드바가 서랍이 되는 폭(md 미만)은 여백도 줄이고 위를 ☰ 와 겹치지 않게 비운다
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-4 px-4 pb-6 pt-14 md:px-6 md:py-12 lg:flex-row lg:gap-10">
      <SettingsNav
        workspaceId={workspaceId}
        groups={groups.map((group) => ({ scope: group.scope, label: group.label, sections: group.sections.map((section) => ({ id: section.id, label: section.label })) }))}
        currentId={current.id}
        currentLabel={current.label}
      />

      <section aria-labelledby="settings-title" className="flex min-w-0 flex-1 flex-col">
        <h1 id="settings-title" data-testid="settings-title" className="border-b border-[rgb(240,239,237)] pb-3 text-lg font-semibold dark:border-[#2c2c2b]">
          {current.label}
        </h1>
        {items.map((item) => {
          const definition = settingDefinition(item.key)
          // 시간대(LR-2) — 검색되는 목록이 있는 전용 컨트롤(일반 글자 행을 비틀지 않는다). 그 앞에 읽기 전용 "언어" 한 줄
          if (item.key === 'account.time_zone' && item.editable && typeof item.value === 'string') {
            return (
              <Fragment key={item.key}>
                <LanguageRow />
                <TimeZoneRow workspaceId={workspaceId} settingKey={item.key} label={item.label} description={item.description} value={item.value} />
              </Fragment>
            )
          }
          return (
            <SettingRow
              key={item.key}
              workspaceId={workspaceId}
              settingKey={item.key}
              label={item.label}
              description={item.description}
              control={item.control}
              value={item.value}
              editable={item.editable}
              planRequired={item.planRequired}
              readOnlyNote={item.planRequired ? SETTING_PLAN_NOTE : definition === null ? null : editorsNote(definition)}
              notice={item.notice}
            />
          )
        })}
        {sectionPanels.map((panel) => (
          <SettingPanelView key={panel.id} id={panel.id} ctx={ctx} />
        ))}
      </section>
    </main>
  )
}
