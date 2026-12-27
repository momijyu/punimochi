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

const unsupported = 'PNG・JPEG・WebP・AVIF・HEIF/HEICを選んでね。'
const animatedError = 'アニメーションは使えません。静止画を選んでね。'
const invalidError = '画像を読み込めませんでした。ファイルを確認してね。'

function checkSize(width: number, height: number) {
  if (width * height > maxPixels || Math.max(width, height) > maxEdge) {
    throw new Error('画像が大きすぎます。長辺を4096px以下に縮めて試してね。')
  }
}

// Read container metadata before allocating a decoded bitmap. Animation chunks
// are rejected even if the browser would silently decode only the first frame.
function validate(buffer: ArrayBuffer): string {
  const data = new DataView(buffer)
  if (data.byteLength < 12) throw new Error('画像が壊れているようです。別の画像で試してね。')
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(buffer, i, 4))
  const png = data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a
  const webp = tag(0) === 'RIFF' && tag(8) === 'WEBP'
  if (png || webp) return validatePngOrWebp(data, png)
  if (data.getUint16(0) === 0xffd8) return validateJpeg(data)
  if (tag(4) === 'ftyp') return validateIsoBmff(data, buffer)
  if (data.byteLength < 30) throw new Error('画像が壊れているようです。別の画像で試してね。')
  throw new Error(unsupported)
}

function validatePngOrWebp(data: DataView, png: boolean) {
  if (data.byteLength < 30) throw new Error('画像が壊れているようです。別の画像で試してね。')
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + i, 4))
  let width = 0, height = 0
  const invalid = new Error(invalidError)
  for (let pos = png ? 8 : 12; pos + 8 <= data.byteLength;) {
    const kind = tag(pos + (png ? 4 : 0))
    const length = data.getUint32(pos + (png ? 0 : 4), !png)
    const start = pos + 8
    if (start + length > data.byteLength) throw invalid
    if (kind === 'acTL' || kind === 'ANIM' || kind === 'ANMF' ||
        (kind === 'VP8X' && (data.getUint8(start) & 2))) {
      throw new Error(animatedError)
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
    checkSize(width, height)
    pos = start + length + (png ? 4 : length % 2)
  }
  if (!width || !height) throw invalid
  return png ? 'image/png' : 'image/webp'
}

function validateJpeg(data: DataView) {
  const invalid = new Error(invalidError)
  for (let pos = 2; pos < data.byteLength;) {
    if (data.getUint8(pos++) !== 0xff) throw invalid
    while (pos < data.byteLength && data.getUint8(pos) === 0xff) pos++
    if (pos >= data.byteLength) break
    const marker = data.getUint8(pos++)
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (pos + 2 > data.byteLength) throw invalid
    const length = data.getUint16(pos)
    if (length < 2 || pos + length > data.byteLength) throw invalid
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
    if (isSof && length >= 7) {
      const height = data.getUint16(pos + 3)
      const width = data.getUint16(pos + 5)
      if (!width || !height) throw invalid
      checkSize(width, height)
      return 'image/jpeg'
    }
    pos += length
  }
  throw invalid
}

function validateIsoBmff(data: DataView, buffer: ArrayBuffer) {
  const invalid = new Error(invalidError)
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(buffer, i, 4))
  const ftypSize = data.getUint32(0)
  if (ftypSize < 16 || ftypSize > data.byteLength) throw invalid
  const brands = new Set<string>([tag(8)])
  for (let pos = 16; pos + 4 <= ftypSize; pos += 4) brands.add(tag(pos))
  if (brands.has('avis') || brands.has('msf1')) throw new Error(animatedError)
  const isAvif = brands.has('avif')
  const isHeic = brands.has('heic') || brands.has('heix')
  const isHeif = isHeic || brands.has('heim') || brands.has('heis') ||
    brands.has('hevc') || brands.has('hevx') || brands.has('mif1')
  if (!isAvif && !isHeif) throw new Error(unsupported)

  let found = false
  const scan = (start: number, end: number) => {
    for (let pos = start; pos + 8 <= end;) {
      let size = data.getUint32(pos)
      const kind = tag(pos + 4)
      let header = 8
      if (size === 1) {
        if (pos + 16 > end || data.getUint32(pos + 8) !== 0) throw invalid
        size = data.getUint32(pos + 12)
        header = 16
      } else if (size === 0) {
        size = end - pos
      }
      if (size < header || pos + size > end) throw invalid
      const body = pos + header
      const boxEnd = pos + size
      if (kind === 'meta' && body + 4 <= boxEnd) scan(body + 4, boxEnd)
      else if (kind === 'iprp' || kind === 'ipco') scan(body, boxEnd)
      else if (kind === 'ispe' && body + 12 <= boxEnd) {
        const width = data.getUint32(body + 4)
        const height = data.getUint32(body + 8)
        if (width && height) {
          checkSize(width, height)
          found = true
        }
      }
      pos = boxEnd
    }
  }
  scan(0, data.byteLength)
  if (!found) throw invalid
  if (isAvif) return 'image/avif'
  return isHeic ? 'image/heic' : 'image/heif'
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
  if (!transparent) return full
  return { x: left, y: top, width: right - left, height: bottom - top }
}

let sampleAttempt = 0
export async function loadPicture(file?: File): Promise<Picture> {
  // WebKit can reuse a failed image request even after connectivity returns.
  let url = '/nekomochi.svg' + (sampleAttempt ? '?retry=' + sampleAttempt : '')
  let type = ''
  if (file) {
    if (file.size > maxBytes) throw new Error('ファイルが大きすぎます。10 MB以下の画像を選んでね。')
    type = validate(await file.arrayBuffer())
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
    if ((type === 'image/heic' || type === 'image/heif') && error instanceof DOMException) {
      throw new Error('このブラウザではHEIF/HEICを開けません。Safariで開くか、PNG・JPEG・WebP・AVIFで試してね。')
    }
    throw error
  } finally {
    if (file) URL.revokeObjectURL(url)
  }
}
