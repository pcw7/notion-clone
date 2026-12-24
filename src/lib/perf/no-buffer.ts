/**
 * 브라우저 묶음에서 Node 의 `buffer` 자리에 서는 모듈 (BD-6 · `next.config.ts` 의 `turbopack.resolveAlias`)
 *
 * Yjs 가 쓰는 `lib0/buffer` 에는 Node 전용 가지(`Buffer.from(…).toString('base64')`)가 있다. 브라우저에서는 `btoa` 가지로 가서 부르지
 * 않지만, 번들러는 `Buffer` 라는 이름만 보고 호환 코드 6.8KB(gzip)를 편집기의 첫 JS 에 끼워 넣는다. 그 자리를 이것으로 바꾼다.
 *
 * 화면 코드가 `Buffer` 를 쓰면 여기서 던진다. 그 전에 `scripts/check-bundle.mjs` 가 빌드 뒤에 잡는다 — `atob` · `btoa` ·
 * `TextEncoder` 를 쓴다(`collab-protocol.ts` 의 `decodeBodyState`).
 */
const refuse = (): never => {
  throw new Error('브라우저에는 Buffer 가 없다 — atob · btoa · TextEncoder 를 쓴다(src/lib/perf/no-buffer.ts)')
}

export const Buffer = { from: refuse, alloc: refuse, concat: refuse, byteLength: refuse, isBuffer: () => false }
