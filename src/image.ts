import { lightMap, maskSize } from './gloss'

const maxBytes = 10 * 1024 * 1024
const maxPixels = 16_777_216
const maxEdge = 8192
const textureSize = 1536

export type Picture = {
  pixels: HTMLCanvasElement
  alpha: Uint8ClampedArray
  light: Uint8ClampedArray
  width: number
  height: number
  sample: boolean
}

export function surface(size: number, read = false) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: read })
  if (!context) throw new Error('描画の準備ができませんでした。ページを再読み込みしてください。')
  return context
}

// Read container metadata before allocating a decoded bitmap. Animation chunks
// are rejected even if the browser would silently decode only the first frame.
function validate(buffer: ArrayBuffer) {
  const data = new DataView(buffer)
  if (data.byteLength < 30) throw new Error('画像が壊れているようです。別の画像で試してね。')
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(buffer, i, 4))
  const png = data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a
  if (!png && !(tag(0) === 'RIFF' && tag(8) === 'WEBP')) {
    throw new Error('透過PNGかWebPを選んでね。JPEGなどには対応していません。')
  }
  let width = 0, height = 0
  const invalid = new Error('画像を読み込めませんでした。ファイルを確認してね。')
  for (let pos = png ? 8 : 12; pos + 8 <= data.byteLength;) {
    const kind = tag(pos + (png ? 4 : 0))
    const length = data.getUint32(pos + (png ? 0 : 4), !png)
    const start = pos + 8
    if (start + length > data.byteLength) throw invalid
    if (kind === 'acTL' || kind === 'ANIM' || kind === 'ANMF' ||
        (kind === 'VP8X' && (data.getUint8(start) & 2))) {
      throw new Error('アニメーションは使えません。静止画を選んでね。')
    }
    if (kind === 'IHDR' && png && length === 13) {
      width = data.getUint32(start)
      height = data.getUint32(start + 4)
    } else if (!png && kind === 'VP8X' && length >= 10) {
      width = 1 + (data.getUint32(start + 4, true) & 0xffffff)
      // The height occupies bytes 7–9. Drop the last width byte after reading LE.
      height = 1 + (data.getUint32(start + 6, true) >>> 8)
    } else if (!png && kind === 'VP8L' && length >= 5) {
      const bits = data.getUint32(start + 1, true)
      width = (bits & 0x3fff) + 1
      height = ((bits >>> 14) & 0x3fff) + 1
    } else if (!png && kind === 'VP8 ' && length >= 10) {
      width = data.getUint16(start + 6, true) & 0x3fff
      height = data.getUint16(start + 8, true) & 0x3fff
    }
    if (width * height > maxPixels || Math.max(width, height) > maxEdge) {
      throw new Error('画像が大きすぎます。長辺を4096px以下に縮めて試してね。')
    }
    pos = start + length + (png ? 4 : length % 2)
  }
  if (!width || !height) throw invalid
  return png ? 'image/png' : 'image/webp'
}

const fit = (width: number, height: number) => Math.min(.68 / width, .55 / height)

// Inspect original pixels before scaling, in tiles so even a 16 MP image
// doesn't need a second full-size canvas. Preserve ordinary intentional padding.
function artworkBounds(img: HTMLImageElement) {
  const width = img.naturalWidth, height = img.naturalHeight
  const full = { x: 0, y: 0, width, height }
  const tile = Math.min(1024, Math.max(width, height))
  const ctx = surface(tile, true)
  let left = width, top = height, right = 0, bottom = 0
  let transparent = false
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      const w = Math.min(tile, width - x), h = Math.min(tile, height - y)
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(img, x, y, w, h, 0, 0, w, h)
      const { data } = ctx.getImageData(0, 0, w, h)
      for (let j = 0, k = 3; j < h; j++) {
        let first = w, last = -1
        for (let i = 0; i < w; i++, k += 4) {
          if (data[k] < 255) transparent = true
          if (data[k] === 0) continue
          if (first === w) first = i
          last = i
        }
        if (last < 0) continue
        left = Math.min(left, x + first)
        right = Math.max(right, x + last + 1)
        top = Math.min(top, y + j)
        bottom = Math.max(bottom, y + j + 1)
      }
      // More pixels can only expand the bounds. Stop once we know no zoom is needed.
      if (transparent && right > left && fit(right - left, bottom - top) <= 2 * fit(width, height)) return full
    }
  }
  if (!right) throw new Error('画像全体が透明です。絵が入った画像を選んでね。')
  if (!transparent) throw new Error('透明な部分がありません。背景を透過した画像を選んでね。')
  return { x: left, y: top, width: right - left, height: bottom - top }
}

let sampleAttempt = 0
export async function loadPicture(file?: File): Promise<Picture> {
  // WebKit can reuse a failed image request even after connectivity returns.
  let url = '/nekomochi.svg' + (sampleAttempt ? '?retry=' + sampleAttempt : '')
  if (file) {
    if (file.size > maxBytes) throw new Error('ファイルが大きすぎます。10 MB以下の画像を選んでね。')
    const type = validate(await file.arrayBuffer())
    url = URL.createObjectURL(file.slice(0, file.size, type))
  }
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    const src = file ? artworkBounds(img) : { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight }
    const scale = fit(src.width, src.height)
    const width = src.width * scale
    const height = src.height * scale
    const ctx = surface(textureSize)
    const w = Math.max(1, Math.round(width * textureSize))
    const h = Math.max(1, Math.round(height * textureSize))
    const x = Math.floor((textureSize - w) / 2)
    const y = Math.floor((textureSize - h) / 2)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, src.x, src.y, src.width, src.height, x, y, w, h)
    const hitMap = surface(maskSize)
    hitMap.drawImage(ctx.canvas, 0, 0, maskSize, maskSize)
    const alpha = hitMap.getImageData(0, 0, maskSize, maskSize).data
    if (!alpha.some((value, i) => i % 4 === 3 && value > 0)) {
      throw new Error('絵が小さすぎてつかめません。余白を減らした画像で試してね。')
    }
    return { pixels: ctx.canvas, alpha, light: lightMap(alpha), width, height, sample: !file }
  } catch (error) {
    if (!file) sampleAttempt++
    throw error
  } finally {
    if (file) URL.revokeObjectURL(url)
  }
}
