import { test } from 'node:test'
import assert from 'node:assert/strict'

import { avatarFailureMessage } from './avatar-messages.ts'

test('사진 패널의 거부 문구 — 코드마다 다른 말 · 모르는 코드는 일반 문구', () => {
  const codes = ['unsupported_type', 'too_large', 'empty_file', 'session_required', 'unauthenticated']
  const messages = codes.map(avatarFailureMessage)
  assert.equal(new Set(messages).size, codes.length)
  assert.match(avatarFailureMessage('unsupported_type'), /PNG · JPEG · GIF · WEBP/)
  assert.match(avatarFailureMessage('too_large'), /1MB/)
  assert.equal(avatarFailureMessage('nope'), avatarFailureMessage(undefined))
})
