import { test, expect, type Page } from '@playwright/test'

async function png(page: Page, background: 'clear' | 'solid' | 'empty' = 'clear') {
  const url = await page.evaluate(type => {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 320
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#195acb'
    if (type === 'solid') ctx.fillRect(0, 0, 128, 320)
    if (type === 'clear') ctx.fillRect(8, 20, 112, 280)
    return canvas.toDataURL()
  }, background)
  return Buffer.from(url.split(',')[1], 'base64')
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  await page.locator('#change').click()
})

test('transparent PNG, WebP and return to the sample', async ({page}) => {
  const image = page.locator('#file')
  const requests: string[] = []
  page.on('request', request => {
    if (request.method() !== 'GET' || request.url().startsWith('http') && request.resourceType() === 'fetch') {
      requests.push(request.url())
    }
  })
  await image.setInputFiles({name: 'portrait.png', mimeType: 'image/png', buffer: await png(page)})
  await expect(page.locator('#images')).toBeHidden()
  const ratio = () => page.locator('#scene').evaluate(el =>
    parseFloat(el.style.getPropertyValue('--image-w')) / parseFloat(el.style.getPropertyValue('--image-h')))
  expect(await ratio()).toBeCloseTo(.4)
  await expect(page.locator('canvas#toy')).toHaveAttribute('aria-label', /選んだ画像/)
  await page.locator('#change').click()
  // Lossless 16 x 16 WebP with an 8 x 8 green square on transparency.
  const webp = Buffer.from('UklGRiwAAABXRUJQVlA4TCAAAAAvD8ADEA8wuzMzVfMf8CDItpnB/C0vsVwhov8TQM6HBA==', 'base64')
  await image.setInputFiles({ name: 'square.webp', mimeType: 'image/webp', buffer: webp })
  await expect(page.locator('#images')).toBeHidden()
  expect(await ratio()).toBeCloseTo(1)
  await page.locator('#change').click()
  await page.locator('#sample').click()
  await expect(page.locator('canvas#toy')).toHaveAttribute('aria-label', /ねこもち/)
  expect(requests).toEqual([])
})

test('accepts an extended WebP with alpha but rejects an animated WebP', async ({page}) => {
  // A canvas-encoded 64×64 VP8X + ALPH + VP8 file, not the VP8L path above.
  const file = page.locator('#file')
  await file.setInputFiles('tests/fixtures/alpha-64x64.webp')
  await expect(page.locator('#images')).toBeHidden()
  await expect(page.locator('#toy')).toHaveAttribute('aria-label', /選んだ画像/)
  await page.locator('#change').click()
  await file.setInputFiles('tests/fixtures/animated.webp')
  await expect(page.locator('#uploadStatus')).toContainText('アニメーション')
  await expect(page.locator('#toy')).toHaveAttribute('aria-label', /選んだ画像/)
})

test('large transparent margins are fitted to the artwork and the result can be grabbed', async ({page}) => {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2048
    // Off-centre and straddling the tile boundary.
    canvas.getContext('2d')!.fillRect(960, 1300, 128, 128)
    return canvas.toDataURL().split(',')[1]
  })
  await page.locator('#file').setInputFiles({name: 'margin.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')})
  await expect(page.locator('#images')).toBeHidden()
  const toy = page.locator('canvas#toy')
  const samples = await toy.evaluate(canvas => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.drawImage(canvas, 0, 0, 100, 100)
    return [15, 30, 50, 70, 85].map(x => ctx.getImageData(x, 50, 1, 1).data[3])
  })
  expect(samples).toEqual([0, 255, 255, 255, 0])
  const box = (await toy.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('#hint')).toHaveClass('dismiss')
})

test('opaque PNG and JPEG images are accepted and can be grabbed', async ({page}) => {
  await page.locator('#file').setInputFiles({name: 'solid.png', mimeType: 'image/png', buffer: await png(page, 'solid')})
  await expect(page.locator('#images')).toBeHidden()
  await expect(page.locator('#toy')).toHaveAttribute('aria-label', /選んだ画像/)
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 120
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ff92b0'
    ctx.fillRect(0, 0, 160, 120)
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
  })
  await page.locator('#change').click()
  await page.locator('#file').setInputFiles({name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64')})
  await expect(page.locator('#images')).toBeHidden()
  const ratio = await page.locator('#scene').evaluate(el =>
    parseFloat(el.style.getPropertyValue('--image-w')) / parseFloat(el.style.getPropertyValue('--image-h')))
  expect(ratio).toBeCloseTo(160 / 120)
  const box = (await page.locator('canvas#toy').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('#hint')).toHaveClass('dismiss')
})

function isoBmff(brand: string, width = 64, height = 64) {
  const ftyp = Buffer.alloc(20)
  ftyp.writeUInt32BE(20, 0)
  ftyp.write('ftyp', 4)
  ftyp.write(brand, 8)
  ftyp.write('mif1', 16)
  const ispe = Buffer.alloc(20)
  ispe.writeUInt32BE(20, 0)
  ispe.write('ispe', 4)
  ispe.writeUInt32BE(width, 12)
  ispe.writeUInt32BE(height, 16)
  const ipco = Buffer.alloc(8 + ispe.length)
  ipco.writeUInt32BE(ipco.length, 0)
  ipco.write('ipco', 4)
  ispe.copy(ipco, 8)
  const iprp = Buffer.alloc(8 + ipco.length)
  iprp.writeUInt32BE(iprp.length, 0)
  iprp.write('iprp', 4)
  ipco.copy(iprp, 8)
  const meta = Buffer.alloc(12 + iprp.length)
  meta.writeUInt32BE(meta.length, 0)
  meta.write('meta', 4)
  iprp.copy(meta, 12)
  return Buffer.concat([ftyp, meta])
}

test('invalid or oversized images give an explanation and keep the current image', async ({page}) => {
  const animated = await png(page)
  animated.write('acTL', 37)
  const oversized = await png(page)
  oversized.writeUInt32BE(9000, 16)
  const cases: [Buffer, string, string][] = [
    [await png(page, 'empty'), '画像全体が透明', 'empty.png'],
    [animated, 'アニメーション', 'anim.png'],
    [isoBmff('avis'), 'アニメーション', 'anim.avif'],
    [isoBmff('msf1'), 'アニメーション', 'anim.heif'],
    [isoBmff('heic', 9000, 64), '画像が大きすぎます', 'huge.heic'],
    [isoBmff('heic'), 'HEIF/HEICを開けません', 'sample.heic'],
    [oversized, '画像が大きすぎます', 'huge.png'],
    [Buffer.from('broken'), '壊れている', 'broken.bin'],
    [Buffer.alloc(40), 'PNG・JPEG・WebP・AVIF・HEIF/HEIC', 'unknown.bin'],
    [Buffer.alloc(10 * 1024 * 1024 + 1), '10 MB以下', 'big.png']
  ]
  for (const [buffer, text, name] of cases) {
    await page.locator('#file').setInputFiles({name, mimeType: 'application/octet-stream', buffer})
    await expect(page.locator('#uploadStatus')).toContainText(text)
  }
  await page.locator('#images .close').click()
  await expect(page.locator('canvas#toy')).toHaveAttribute('aria-label', /ねこもち/)
})
