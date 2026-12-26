import { test, expect, type Page } from '@playwright/test'
import { lightMap, lightSize, maskSize } from '../src/gloss'

test('the rim fades at a forked tip but stays bright on the smooth side', () => {
  const alpha = new Uint8ClampedArray(maskSize * maskSize * 4)
  // Two points separated by a notch narrower than the lighting blur.
  for (let y = 60; y < 196; y++) {
    const tip = Math.max(0, 18 - Math.abs(y - 82) * 2, 18 - Math.abs(y - 97) * 2)
    for (let x = 60; x < 180 + tip; x++) alpha[(y * maskSize + x) * 4 + 3] = 255
  }
  const light = lightMap(alpha)
  const scale = lightSize / maskSize
  function brightestRim(y: number) {
    let peak = 0
    for (let x = 160 * scale; x < 180 * scale; x++) {
      peak = Math.max(peak, light[(y * scale * lightSize + x) * 4 + 2])
    }
    return peak
  }
  expect(brightestRim(120)).toBeGreaterThan(150)
  for (let y = 86; y <= 94; y++) expect(brightestRim(y)).toBeLessThan(30)
})

// A flat gray disc makes the position and intensity of the highlights
// measurable. Include a translucent patch and a cutout near its edge.
async function loadDisc(page: Page) {
  await page.goto('/')
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#888888'
    ctx.beginPath()
    ctx.arc(128, 128, 112, 0, Math.PI * 2)
    ctx.fill()
    ctx.clearRect(106, 42, 44, 24)
    ctx.clearRect(196, 112, 38, 32)
    ctx.globalAlpha = .5
    ctx.fillRect(196, 112, 38, 32)
    return canvas.toDataURL().split(',')[1]
  })
  await page.locator('#change').click()
  await page.locator('#file').setInputFiles({ name: 'disc.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await expect(page.locator('#images')).toBeHidden()
}

async function measure(page: Page, selector = '#toy') {
  return page.locator(selector).evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.canvas.width = ctx.canvas.height = 200
    ctx.drawImage(el as CanvasImageSource, 0, 0, 200, 200)
    const pixels = ctx.getImageData(0, 0, 200, 200).data
    const red = (x: number, y: number) => pixels[(y * 200 + x) * 4]
    const alpha = (x: number, y: number) => pixels[(y * 200 + x) * 4 + 3]
    let sum = 0, count = 0
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        if (alpha(x, y) === 255 && red(x, y) > 240) { sum += x; count++ }
      }
    }
    return {
      white: red(80, 82), center: red(100, 100), base: red(100, 143),
      alpha: [alpha(10, 10), alpha(100, 68), alpha(136, 100)],
      highlightX: sum / count,
    }
  })
}

test('gloss follows the pull, preserves alpha, and saves independently', async ({ page }, info) => {
  await loadDisc(page)
  const settings = page.locator('#settings')
  const slider = page.getByRole('slider', { name: '光の反射' })
  await settings.click()
  await expect(slider).toHaveValue('70')
  const initial = await measure(page)
  await slider.press('Home')
  await expect(page.locator('#shine')).toHaveText('0')
  const off = await measure(page)
  expect(off.white).toBe(136)
  expect(off.base).toBe(off.white)
  await slider.press('End')
  const full = await measure(page)
  expect(initial.white).toBeGreaterThan(off.white)
  expect(full.white).toBeGreaterThan(initial.white)
  expect(full.center).toBe(off.center)
  expect(full.base).toBeLessThan(off.base)
  expect(full.alpha).toEqual(off.alpha)
  expect(full.alpha[0]).toBe(0)
  expect(full.alpha[1]).toBe(0)
  expect(full.alpha[2]).toBeGreaterThan(120)
  expect(full.alpha[2]).toBeLessThan(135)
  await settings.click()
  await page.screenshot({path: info.outputPath('disc.png')})
  const canvas = page.locator('#toy')
  await canvas.focus()
  await page.keyboard.down('ArrowRight')
  await expect.poll(async () => (await measure(page)).highlightX).toBeGreaterThan(full.highlightX + 8)
  await page.keyboard.up('ArrowRight')
  await page.reload()
  await settings.click()
  await expect(slider).toHaveValue('100')
  await expect(page.locator('#wobble')).toHaveValue('50')
  await page.locator('#restore').click()
  await expect(slider).toHaveValue('70')
})

test('movie and GIF retain the selected reflection strength', async ({ page }) => {
  await loadDisc(page)
  for (const key of ['End', 'Home']) {
    await page.locator('#settings').click()
    await page.locator('#gloss').press(key)
    await page.locator('#record').click()
    await expect(page.locator('#count')).not.toHaveText('5.0')
    await page.locator('#stop').click()
    await expect(page.locator('#download')).toBeEnabled()
    await expect(page.locator('#player :is(video,img):visible')).toHaveCount(1)
    for (const selector of ['#player video', '#player img']) {
      if (!await page.locator(selector).isVisible()) continue
      await expect.poll(async () => {
        const { white, center } = await measure(page, selector)
        return center > 110 && (key === 'End' ? white - center > 80 : Math.abs(white - center) < 8)
      }).toBe(true)
      if (selector === '#player video') {
        await page.locator('#gif').click()
        await expect(page.locator('#player img')).toBeVisible()
      }
    }
    await page.locator('#preview .close').click()
  }
})
