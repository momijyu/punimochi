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

test('invalid or oversized images give an explanation and keep the current image', async ({page}) => {
  const animated = await png(page)
  animated.write('acTL', 37)
  const oversized = await png(page)
  oversized.writeUInt32BE(9000, 16)
  const cases: [Buffer, string][] = [
    [await png(page, 'solid'), '透明な部分がありません'],
    [await png(page, 'empty'), '画像全体が透明'],
    [animated, 'アニメーション'],
    [oversized, '画像が大きすぎます'],
    [Buffer.from('broken'), '壊れている'],
    [Buffer.alloc(40), 'PNGかWebP'],
    [Buffer.alloc(10 * 1024 * 1024 + 1), '10 MB以下']
  ]
  for (const [buffer, text] of cases) {
    await page.locator('#file').setInputFiles({name: 'bad.png', mimeType: 'image/png', buffer})
    await expect(page.locator('#uploadStatus')).toContainText(text)
  }
  await page.locator('#images .close').click()
  await expect(page.locator('canvas#toy')).toHaveAttribute('aria-label', /ねこもち/)
})
