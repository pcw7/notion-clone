import { test } from 'node:test'
import assert from 'node:assert/strict'

import { avatarFileMime, avatarPath, avatarStorageKey, avatarUrlOf, parseAvatarPath, personInitial } from './avatar.ts'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const TOKEN = 'abcdefghijklmnopqrstuv'

test('사진 경로 — 그 사람의 id · 22자 토큰 · 받는 확장자 넷만', () => {
  const path = avatarPath(ID, TOKEN, 'webp')
  assert.equal(path, `/api/avatars/${ID}/${TOKEN}.webp`)
  assert.deepEqual(parseAvatarPath(path), { userId: ID, file: `${TOKEN}.webp` })
  assert.equal(avatarStorageKey(ID, `${TOKEN}.webp`), `avatars/${ID}/${TOKEN}.webp`)
  for (const bad of [
    `/api/avatars/${ID}/${TOKEN}.svg`,
    `/api/avatars/${ID}/${TOKEN}x.png`,
    `/api/avatars/${ID}/../${TOKEN}.png`,
    `/api/avatars/${ID.toUpperCase()}/${TOKEN}.png`,
    `/api/avatars/${ID}/${TOKEN}.png?x=1`,
    `https://example.com/api/avatars/${ID}/${TOKEN}.png`,
  ]) {
    assert.equal(parseAvatarPath(bad), null, bad)
    assert.equal(avatarUrlOf(bad), null, bad)
  }
  assert.equal(avatarUrlOf(path), path)
  assert.equal(avatarUrlOf(null), null)
  assert.equal(avatarUrlOf(42), null)
})

test('파일 이름의 MIME — 넷만 · 그 밖은 null', () => {
  assert.equal(avatarFileMime(`${TOKEN}.png`), 'image/png')
  assert.equal(avatarFileMime(`${TOKEN}.jpg`), 'image/jpeg')
  assert.equal(avatarFileMime(`${TOKEN}.gif`), 'image/gif')
  assert.equal(avatarFileMime(`${TOKEN}.webp`), 'image/webp')
  assert.equal(avatarFileMime(`${TOKEN}.html`), null)
  assert.equal(avatarFileMime(`${TOKEN}.png.html`), null)
})

test('글자 아바타 — 첫 글자 · 영문은 대문자 · 비면 ?', () => {
  assert.equal(personInitial('  보라 '), '보')
  assert.equal(personInitial('alice'), 'A')
  assert.equal(personInitial('😀 웃음'), '😀', '서로게이트를 반으로 자르지 않는다')
  assert.equal(personInitial(''), '?')
})
