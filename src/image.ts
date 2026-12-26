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
      height = 1 + (data.getUint32(start + 6) >>> 8)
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

export async function loadPicture(file?: File): Promise<Picture> {
  let url = '/nekomochi.svg'
  if (file) {
    if (file.size > maxBytes) throw new Error('ファイルが大きすぎます。10 MB以下の画像を選んでね。')
    const type = validate(await file.arrayBuffer())
    url = URL.createObjectURL(file.slice(0, file.size, type))
  }
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    const scale = Math.min(.68 / img.naturalWidth, .55 / img.naturalHeight)
    const width = img.naturalWidth * scale
    const height = img.naturalHeight * scale
    const ctx = surface(textureSize)
    const w = Math.max(1, Math.round(width * textureSize))
    const h = Math.max(1, Math.round(height * textureSize))
    const x = Math.floor((textureSize - w) / 2)
    const y = Math.floor((textureSize - h) / 2)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, x, y, w, h)
    const { data } = ctx.getImageData(x, y, w, h)
    let transparent = false, visible = false
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) transparent = true
      if (data[i] > 0) visible = true
      if (transparent && visible) break
    }
    if (!visible) throw new Error('画像全体が透明です。絵が入った画像を選んでね。')
    if (!transparent) throw new Error('透明な部分がありません。背景を透過した画像を選んでね。')
    const hitMap = surface(maskSize)
    hitMap.drawImage(ctx.canvas, 0, 0, maskSize, maskSize)
    const alpha = hitMap.getImageData(0, 0, maskSize, maskSize).data
    return { pixels: ctx.canvas, alpha, light: lightMap(alpha), width, height, sample: !file }
  } finally {
    if (file) URL.revokeObjectURL(url)
  }
}
