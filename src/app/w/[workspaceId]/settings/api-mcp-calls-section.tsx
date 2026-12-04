'use client'

/**
 * 최근 MCP 호출 — 설정 → 내 계정 → API 토큰 → 토큰의 "MCP 호출" (MC-3 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3] — 자기 토큰의 최근 50개 · 대상 제목은 지금 볼 수 있을 때만("볼 수 없는 페이지" · "지운 페이지").
 * 토큰 줄의 버튼을 눌러야 이 청크를 받는다(`api-token-panel.tsx` 의 `next/dynamic` — 설정 화면의 첫 JS 에 들지 않는다). 글 · 모양은
 * 의존성 없는 `call-history-format.ts` 에서만 가져온다.
 */

import { useEffect, useState } from 'react'

import { mcpStatusLabel, mcpTargetText, type McpCallEntry } from '@/lib/mcp/call-history-format'

const two = (n: number) => String(n).padStart(2, '0')
const timeText = (iso: string) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}. ${d.getDate()}. ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

export function ApiMcpCallsSection({ workspaceId, tokenId }: { workspaceId: string; tokenId: string }) {
  const [calls, setCalls] = useState<McpCallEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/workspaces/${workspaceId}/api-tokens/${tokenId}/mcp-calls`)
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { calls?: McpCallEntry[] } | null
        if (!live) return
        if (!res.ok || body?.calls === undefined) {
          setCalls([])
          setError('호출 기록을 불러오지 못했습니다.')
        } else setCalls(body.calls)
      })
      .catch(() => {
        if (!live) return
        setCalls([])
        setError('연결에 실패했습니다.')
      })
    return () => {
      live = false
    }
  }, [workspaceId, tokenId])

  if (calls === null) return <p className="mt-2 w-full text-xs text-neutral-500">불러오는 중…</p>
  return (
    <div data-testid="mcp-calls" className="mt-2 flex w-full min-w-0 flex-col gap-1">
      {error !== null && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {calls.length === 0 ? (
        <p data-testid="mcp-calls-empty" className="text-xs text-neutral-500">
          아직 이 토큰으로 부른 MCP 도구가 없습니다.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[20rem] text-left text-xs">
            <thead className="text-neutral-500">
              <tr>
                <th className="py-1 pr-3 font-normal">시각</th>
                <th className="py-1 pr-3 font-normal">도구</th>
                <th className="py-1 pr-3 font-normal">대상</th>
                <th className="py-1 font-normal">상태</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id} data-testid="mcp-call-row" className="border-t border-neutral-100 dark:border-neutral-900">
                  <td className="py-1 pr-3 whitespace-nowrap" suppressHydrationWarning>
                    {timeText(c.at)}
                  </td>
                  <td className="py-1 pr-3 font-mono" data-testid="mcp-call-tool">
                    {c.tool}
                  </td>
                  <td className="max-w-[12rem] truncate py-1 pr-3" data-testid="mcp-call-target">
                    {mcpTargetText(c)}
                  </td>
                  <td className="py-1 whitespace-nowrap" data-testid="mcp-call-status">
                    {mcpStatusLabel(c.status)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-neutral-500">최근 50개까지 · 내 토큰의 기록만 보입니다. 인자와 결과는 남기지 않습니다.</p>
    </div>
  )
}
