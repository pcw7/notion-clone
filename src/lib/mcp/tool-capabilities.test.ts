/**
 * MCP 도구의 능력 — 순수 시험 (MC-4 · F-09-19 "프롬프트 인젝션")
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { READ_ONLY_CAPABILITIES } from '../api/token-capabilities.ts'
import { MCP_TOOLS } from './server.ts'
import { deniedText, fixedToolCapability, MCP_TOOL_VISIBLE_WITH, toolVisible, updatePageCapabilities } from './tool-capabilities.ts'

test('★ 능력 표가 도구 목록과 하나도 다르지 않다 — 도구마다 하나(빠뜨릴 수 없다)', () => {
  assert.deepEqual(Object.keys(MCP_TOOL_VISIBLE_WITH).sort(), MCP_TOOLS.map((t) => t.name).sort())
  for (const t of MCP_TOOLS) assert.ok(MCP_TOOL_VISIBLE_WITH[t.name]!.length > 0, t.name)
})

test('★ 읽기 전용 토큰의 목록에는 읽는 도구뿐이다 — 쓰기 도구는 아예 보이지 않는다', () => {
  const visible = MCP_TOOLS.filter((t) => toolVisible(t.name, READ_ONLY_CAPABILITIES)).map((t) => t.name)
  assert.deepEqual(visible, ['search', 'fetch', 'search-skills', 'query-data-source'])
  assert.deepEqual(MCP_TOOLS.filter((t) => toolVisible(t.name, ['read_content', 'insert_content'])).map((t) => t.name), [
    'search',
    'fetch',
    'search-skills',
    'query-data-source',
    'create-pages',
    'update-page',
  ])
  assert.equal(toolVisible('create-comment', ['insert_comments']), true)
  assert.equal(toolVisible('nope', READ_ONLY_CAPABILITIES), false)
})

test('고정 도구의 능력 — 읽기 셋은 read_content · create-pages 는 insert_content · create-comment 는 insert_comments', () => {
  assert.equal(fixedToolCapability('search'), 'read_content')
  assert.equal(fixedToolCapability('fetch'), 'read_content')
  assert.equal(fixedToolCapability('search-skills'), 'read_content')
  assert.equal(fixedToolCapability('query-data-source'), 'read_content')
  assert.equal(fixedToolCapability('create-pages'), 'insert_content')
  assert.equal(fixedToolCapability('create-comment'), 'insert_comments')
  assert.equal(fixedToolCapability('update-page'), null)
})

test('★ update-page 는 연산별이다 — append 는 insert_content · 제목 · 속성 · replace_text 는 update_content · 한 호출에 필요한 능력을 모두', () => {
  const append = { op: 'append', markdown: 'x' } as const
  const replace = { op: 'replace_text', find: 'a', replace: 'b', all: false } as const
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [append] }), ['insert_content'])
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [replace] }), ['update_content'])
  assert.deepEqual(updatePageCapabilities({ title: 'T', properties: undefined, content: [] }), ['update_content'])
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: { A: 1 }, content: [] }), ['update_content'])
  assert.deepEqual(updatePageCapabilities({ title: 'T', properties: undefined, content: [append] }), ['update_content', 'insert_content'])
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [append, replace, append] }), ['update_content', 'insert_content'])
})

test('★ MD-4 — insert 는 insert_content · update 는 update_content (MD-2 와 같다)', () => {
  const insert = { op: 'insert', markdown: 'x', place: { kind: 'end' } } as const
  const update = { op: 'update', oldStr: 'a', newStr: 'b', replaceAll: false } as const
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [insert] }), ['insert_content'])
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [update] }), ['update_content'])
  assert.deepEqual(updatePageCapabilities({ title: undefined, properties: undefined, content: [insert, update] }), ['update_content', 'insert_content'])
})

test('거부 글 — 고칠 수 있는 글(무엇을 어디서 켜는가)', () => {
  assert.equal(
    deniedText('create-pages', ['insert_content']),
    `This token can't create pages. Ask the token owner to enable "Insert content" in Settings → API tokens.`,
  )
  assert.match(deniedText('update-page', ['update_content', 'insert_content']), /enable "Update content" and "Insert content" in Settings → API tokens\.$/)
  assert.match(deniedText('create-comment', ['insert_comments']), /add comments/)
})
