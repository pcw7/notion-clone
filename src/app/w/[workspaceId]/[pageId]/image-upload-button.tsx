'use client'

/**
 * "파일 올리기" 단추 — 아이콘 고르개의 이미지 탭과 커버의 올리기 탭이 함께 쓴다. 올리는 동안 고르개가 닫혀도(바깥을 눌렀다) 끝난 응답을
 * 넘기지 않는다 — 닫은 사람이 고른 것이 아니다.
 */

import { useEffect, useRef, useState } from 'react'

import { ALLOWED_IMAGE_MIME } from '@/lib/file/limits'
import { uploadImageFile } from '@/lib/file/upload-client'

/** 단추와 숨긴 파일 입력 — `data-testid` 는 `{testId}` · `{testId}-input`. */
export function ImageUploadButton({
  workspaceId,
  testId,
  onError,
  onUploaded,
}: {
  workspaceId: string
  testId: string
  /** 올리기 시작하면 `null`(앞의 까닭을 지운다) · 실패하면 까닭. */
  onError: (message: string | null) => void
  onUploaded: (fileId: string) => void
}) {
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const upload = async (file: File): Promise<void> => {
    onError(null)
    setUploading(true)
    const outcome = await uploadImageFile(workspaceId, file)
    if (!alive.current) return
    setUploading(false)
    if (!outcome.ok) {
      onError(outcome.message)
      return
    }
    onUploaded(outcome.fileId)
  }

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        className="rounded border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
      >
        {uploading ? '올리는 중…' : '파일 올리기'}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept={ALLOWED_IMAGE_MIME.join(',')}
        data-testid={`${testId}-input`}
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // 같은 파일을 다시 고를 수 있게 비운다(같은 값이면 change 가 오지 않는다).
          e.target.value = ''
          if (file !== undefined) void upload(file)
        }}
      />
    </>
  )
}
