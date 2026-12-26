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
