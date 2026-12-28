/**
 * Mermaid 워커의 차례 · 시간 상한 · 결과의 모양 (MM-1 · 가짜 워커 · DOM 없음)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

import { createMermaidQueue, type MermaidReply, type MermaidRequest, type MermaidWorkerLike } from './mermaid-queue.ts'
import { failureMessage, failureOf, sizeSvg, type MermaidResult } from './mermaid-result.ts'

class FakeWorker implements MermaidWorkerLike {
  readonly sent: MermaidRequest[] = []
  terminated = false
  onmessage: ((event: { data: MermaidReply }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  postMessage(message: MermaidRequest): void {
    this.sent.push(message)
  }
  terminate(): void {
    this.terminated = true
  }
  start(): void {
    this.onmessage?.({ data: { id: this.sent.at(-1)!.id, type: 'start' } })
  }
  done(result: MermaidResult = drawn(this.sent.at(-1)!.text)): void {
    this.onmessage?.({ data: { id: this.sent.at(-1)!.id, type: 'done', result } })
  }
}

const drawn = (svg: string): MermaidResult => ({ ok: true, svg, width: 10, height: 10 })
const setup = (timeouts: { timeoutMs?: number; loadTimeoutMs?: number } = {}) => {
  const workers: FakeWorker[] = []
  const queue = createMermaidQueue({
    createWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
    ...timeouts,
  })
  return { queue, workers }
}

test('워커는 하나 · 차례로 — 앞이 끝나야 다음을 보낸다', async () => {
  const { queue, workers } = setup()
  const first = queue.render({}, 'a', 'default')
  const second = queue.render({}, 'b', 'default')
  assert.equal(workers.length, 1)
  assert.deepEqual(workers[0]!.sent.map((m) => m.text), ['a'])
  workers[0]!.done()
  assert.deepEqual(await first, drawn('a'))
  assert.deepEqual(workers[0]!.sent.map((m) => m.text), ['a', 'b'])
  workers[0]!.done()
  assert.deepEqual(await second, drawn('b'))
})

test('★ 같은 주인의 새 요청은 앞 요청을 버린다 — 기다리던 것은 보내지도 않고, 그리던 것은 답만 버린다', async () => {
  const { queue, workers } = setup()
  const owner = {}
  const drawing = queue.render(owner, 'a', 'default')
  const waiting = queue.render(owner, 'b', 'default')
  const latest = queue.render(owner, 'c', 'default')
  assert.equal(await drawing, null)
  assert.equal(await waiting, null)
  workers[0]!.done()
  assert.deepEqual(workers[0]!.sent.map((m) => m.text), ['a', 'c'])
  workers[0]!.done()
  assert.deepEqual(await latest, drawn('c'))
  assert.equal(workers[0]!.terminated, false)
})

test('★ 그리기가 상한을 넘으면 워커를 끝내고 too-big — 다음 요청은 새 워커', async () => {
  const { queue, workers } = setup({ timeoutMs: 20, loadTimeoutMs: 10_000 })
  const slow = queue.render({}, 'slow', 'default')
  const next = queue.render({}, 'next', 'default')
  workers[0]!.start()
  assert.deepEqual(await slow, { ok: false, failure: { kind: 'too-big' } })
  assert.equal(workers[0]!.terminated, true)
  assert.equal(workers.length, 2)
  workers[1]!.done()
  assert.deepEqual(await next, drawn('next'))
  // 같은 글은 다시 그리지 않는다(5초를 또 쓰지 않는다)
  assert.deepEqual(await queue.render({}, 'slow', 'default'), { ok: false, failure: { kind: 'too-big' } })
  assert.equal(workers[1]!.sent.length, 1)
})

test('라이브러리를 받는 시간은 그리기 상한에 넣지 않는다 · 끝내 못 받으면 failed(다음에 다시)', async () => {
  const { queue, workers } = setup({ timeoutMs: 10, loadTimeoutMs: 60 })
  const result = queue.render({}, 'a', 'default')
  await sleep(30)
  assert.equal(workers[0]!.terminated, false)
  assert.deepEqual(await result, { ok: false, failure: { kind: 'failed' } })
  assert.equal(workers[0]!.terminated, true)
  assert.equal(queue.peek('a', 'default'), undefined)
})

test('워커가 죽으면 failed · 다음은 새 워커', async () => {
  const { queue, workers } = setup()
  const first = queue.render({}, 'a', 'default')
  workers[0]!.onerror?.(new Error('chunk'))
  assert.deepEqual(await first, { ok: false, failure: { kind: 'failed' } })
  void queue.render({}, 'a', 'default')
  assert.equal(workers.length, 2)
  workers[1]!.done()
})

test('워커를 만들 수 없어도 던지지 않는다', async () => {
  const queue = createMermaidQueue({
    createWorker: () => {
      throw new Error('no worker')
    },
  })
  assert.deepEqual(await queue.render({}, 'a', 'default'), { ok: false, failure: { kind: 'failed' } })
  assert.deepEqual(await queue.render({}, 'b', 'default'), { ok: false, failure: { kind: 'failed' } })
})

test('결과는 글 · 테마마다 들고 있다', async () => {
  const { queue, workers } = setup()
  const first = queue.render({}, 'a', 'default')
  workers[0]!.done()
  await first
  assert.deepEqual(queue.peek('a', 'default'), drawn('a'))
  assert.equal(queue.peek('a', 'dark'), undefined)
})

test('★ 오류의 갈래와 줄 번호', () => {
  const syntax = failureOf(Object.assign(new Error('Error at line 3'), { code: 'SYNTAX', line: 3 }))
  assert.deepEqual(syntax, { kind: 'syntax', line: 3, detail: 'Error at line 3' })
  assert.equal(failureMessage(syntax), '3번째 줄에서 읽지 못했습니다')
  assert.equal(failureMessage(failureOf({ code: 'UNSUPPORTED_DIAGRAM', line: 0 })), '도표를 읽지 못했습니다')
  assert.equal(failureMessage(failureOf({ code: 'LIMIT' })), '도표가 너무 커서 그리지 못했습니다')
  for (const other of [{ code: 'INTERNAL' }, new TypeError('x'), null, 'x']) {
    assert.equal(failureMessage(failureOf(other)), '도표를 그리지 못했습니다')
  }
})

test('뿌리 svg 에 원래 크기를 적는다 — 안쪽 요소의 width 는 그대로', () => {
  assert.equal(
    sizeSvg('<svg id="a" width="100%" viewBox="0 0 3 4" stroke-width="2"><rect width="1"/></svg>', 3, 4),
    '<svg width="3" height="4" id="a" viewBox="0 0 3 4" stroke-width="2"><rect width="1"/></svg>',
  )
})
