'use client'

/**
 * API 토큰의 능력 고르개 — 미리 정한 둘(전부 · 읽기 전용) + 직접 고르기 (MC-4 · F-09-02)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮ — 토큰의 능력은 사람의 권한과 곱이다. 에이전트(MCP)에는 읽기 전용을 먼저 쓴다
 * (페이지 글에 심은 지시가 에이전트를 조종해도 쓰기가 열리지 않는다).
 *
 * 만들 때(패널의 폼)와 만든 뒤(토큰 줄의 "능력")가 같은 부품을 쓴다. 의존성 없는 순수 모듈(`lib/api/token-capabilities.ts`)만 부른다.
 */

import { useState } from 'react'

import {
  ALL_CAPABILITIES,
  CAPABILITY_LABEL,
  READ_ONLY_CAPABILITIES,
  TOKEN_CAPABILITIES,
  capabilityPreset,
  type CapabilityPreset,
  type TokenCapability,
} from '@/lib/api/token-capabilities'

const PRESETS: readonly { readonly value: CapabilityPreset; readonly label: string; readonly hint: string }[] = [
  { value: 'read_only', label: '읽기 전용', hint: '읽기만 합니다 — 에이전트(MCP)에는 이것을 먼저 쓰세요' },
  { value: 'all', label: '전부', hint: '읽고 · 넣고 · 고칩니다(내 권한 그대로)' },
  { value: 'custom', label: '직접 고르기', hint: '아래에서 하나씩' },
]

export function CapabilityPicker({
  value,
  onChange,
  disabled,
  idPrefix,
}: {
  value: readonly TokenCapability[]
  onChange: (next: TokenCapability[]) => void
  disabled: boolean
  idPrefix: string
}) {
  // 직접 고르기는 사용자가 눌러 열어 둔 상태다 — 고른 것이 우연히 미리 정한 묶음과 같아져도 닫지 않는다
  const [custom, setCustom] = useState(() => capabilityPreset(value) === 'custom')
  const mode: CapabilityPreset = custom ? 'custom' : capabilityPreset(value)

  const choose = (preset: CapabilityPreset) => {
    if (preset === 'custom') {
      setCustom(true)
      return
    }
    setCustom(false)
    onChange([...(preset === 'all' ? ALL_CAPABILITIES : READ_ONLY_CAPABILITIES)])
  }

  const toggle = (capability: TokenCapability, on: boolean) => {
    const next = new Set<TokenCapability>(value)
    if (on) next.add(capability)
    else next.delete(capability)
    // 이메일은 사용자 읽기를 전제한다 — 사용자 읽기를 끄면 이메일도 꺼진다
    if (!next.has('read_users')) next.delete('read_user_emails')
    onChange(TOKEN_CAPABILITIES.filter((c) => next.has(c)))
  }

  return (
    <fieldset data-testid="api-token-capabilities" className="flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1 text-xs font-medium">능력</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {PRESETS.map((p) => (
          <label key={p.value} className="flex items-center gap-1 text-xs" title={p.hint}>
            <input
              type="radio"
              name={`${idPrefix}-preset`}
              data-testid={`api-token-preset-${p.value}`}
              checked={mode === p.value}
              disabled={disabled}
              onChange={() => choose(p.value)}
            />
            {p.label}
          </label>
        ))}
      </div>
      <p className="text-xs text-neutral-500">{PRESETS.find((p) => p.value === mode)!.hint}</p>
      {mode === 'custom' && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {TOKEN_CAPABILITIES.map((c) => (
            <label key={c} className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                data-testid={`api-token-cap-${c}`}
                checked={value.includes(c)}
                disabled={disabled || (c === 'read_user_emails' && !value.includes('read_users'))}
                onChange={(e) => toggle(c, e.target.checked)}
              />
              {CAPABILITY_LABEL[c]}
            </label>
          ))}
        </div>
      )}
      {value.length === 0 && (
        <p role="alert" className="text-xs text-red-600">
          능력을 하나 이상 고르세요.
        </p>
      )}
    </fieldset>
  )
}
