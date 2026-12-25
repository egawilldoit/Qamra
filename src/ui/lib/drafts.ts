import { useSyncExternalStore } from 'react'
import { ApiRequestError, api } from './api'
import type { ChatFileDto } from '../../shared/api'

/** Unsent messages survive a look at another item. They stay in memory only. */

export type DraftFile = {
  key: string
  name: string
  image: boolean
  /** A blob: address, so the image shows before it is sent. */
  preview: string | null
  /** Known once the gateway holds the file. */
  id: string | null
  error: unknown
}
/** A job report that the message is about. */
export type Quote = { job: string; at: number; text: string }
export type Draft = {
  text: string
  files: DraftFile[]
  about: Quote | null
  /** Counts up when something else than typing filled the box, so it takes the focus. */
  filled: number
}

const EMPTY: Draft = { text: '', files: [], about: null, filled: 0 }
const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getDraft = (key: string) => drafts.get(key) ?? EMPTY
export const useDraft = (key: string): Draft => useSyncExternalStore(subscribe, () => getDraft(key))

export function changeDraft(key: string, next: Partial<Draft>) {
  drafts.set(key, { ...getDraft(key), ...next })
  for (const listener of listeners) listener()
}

/** Puts words or a report into the message box, before what is already there. */
export function fillDraft(key: string, { text = '', about }: { text?: string; about?: Quote }) {
  const now = getDraft(key)
  changeDraft(key, {
    text: [text, now.text].filter(Boolean).join('\n'),
    ...(about ? { about } : {}),
    filled: now.filled + 1,
  })
}

/** What Hermes and the page accept. */
export const MAX_FILES = 10
const MAX_BYTES = 8 * 1024 * 1024
/** Larger images only cost time: models scale them down to about this. */
const MAX_SIDE = 2000
const KEEP_BYTES = 1_000_000
const READY_TYPES = ['image/png', 'image/jpeg', 'image/webp']

/** Makes an image small in the browser, so it is on its way before the message is written. */
async function shrink(file: File): Promise<{ blob: Blob; image: boolean }> {
  if (file.type === 'image/gif') return { blob: file, image: true }
  if (!file.type.startsWith('image/')) return { blob: file, image: false }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    // A kind of image this browser cannot read travels as a file.
    return { blob: file, image: READY_TYPES.includes(file.type) }
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= KEEP_BYTES && READY_TYPES.includes(file.type)) return { blob: file, image: true }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return { blob: file, image: READY_TYPES.includes(file.type) }
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    // A browser that cannot write WebP answers with PNG, which stays sharp and is fine too.
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86))
    if (!blob) return { blob: file, image: READY_TYPES.includes(file.type) }
    if (blob.type !== 'image/webp' && blob.size > KEEP_BYTES) {
      // JPEG has no transparency, and without a ground it would turn black.
      context.globalCompositeOperation = 'destination-over'
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
      if (jpeg) return { blob: jpeg, image: true }
    }
    return { blob, image: true }
  } finally {
    bitmap.close()
  }
}

export function addFiles(key: string, path: string, files: File[]) {
  const room = MAX_FILES - getDraft(key).files.length
  const entries = files.slice(0, Math.max(0, room)).map((file) => ({ file, key: crypto.randomUUID() }))
  if (entries.length === 0) return
  changeDraft(key, {
    files: [
      ...getDraft(key).files,
      ...entries.map(({ file, key }) => ({ key, name: file.name || 'image', image: file.type.startsWith('image/'), preview: null, id: null, error: null })),
    ],
  })
  for (const entry of entries) void upload(key, path, entry.key, entry.file)
}

async function upload(draft: string, path: string, key: string, file: File) {
  const update = (next: Partial<DraftFile>) =>
    changeDraft(draft, { files: getDraft(draft).files.map((other) => (other.key === key ? { ...other, ...next } : other)) })
  const wanted = () => getDraft(draft).files.some((other) => other.key === key)
  try {
    const { blob, image } = await shrink(file)
    if (blob.size > MAX_BYTES) throw new ApiRequestError(413, 'invalid_request', 'This file is too large. The limit is 8 MB.')
    if (blob.size === 0) throw new ApiRequestError(400, 'invalid_request', 'This file is empty.')
    if (!wanted()) return
    update({ image, preview: image ? URL.createObjectURL(blob) : null })
    const { id, image: known } = await api<ChatFileDto>(`${path}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: blob })
    update({ id, image: known })
  } catch (error) {
    update({ error })
  }
}

export function removeFile(draft: string, key: string) {
  const { files } = getDraft(draft)
  release(files.filter((file) => file.key === key))
  changeDraft(draft, { files: files.filter((file) => file.key !== key) })
}

export function release(files: { preview: string | null }[]) {
  for (const { preview } of files) if (preview) URL.revokeObjectURL(preview)
}
