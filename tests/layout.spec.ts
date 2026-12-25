import { expect, test, type Page } from '@playwright/test'

async function canvasState(page: Page) {
  return page.locator('canvas').evaluate(canvas => {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.canvas.width = ctx.canvas.height = 128
    ctx.drawImage(canvas, 0, 0, 128, 128)
    return {
      corner: ctx.getImageData(0, 0, 1, 1).data[3],
      center: ctx.getImageData(64, 64, 1, 1).data[3],
      image: ctx.canvas.toDataURL(),
    }
  })
}

test.beforeEach(async ({page}) => {
  await page.goto('/')
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  await page.evaluate(() => document.fonts.ready)
})

test('initial layout and deformation', async ({ page }, info) => {
  const toy = page.locator('canvas')
  const initial = await canvasState(page)
  expect(initial.corner).toBe(0)
  expect(initial.center).toBe(255)
  await page.screenshot({ path: info.outputPath('screen.png') })
  const rect = (await toy.boundingBox())!
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await expect.poll(async () => (await canvasState(page)).image === initial.image).toBe(false)
  await page.mouse.move(center.x + rect.width * .29, center.y - rect.height * .14, { steps: 6 })
  await page.waitForTimeout(200)
  expect((await canvasState(page)).image).not.toBe(initial.image)
  await page.screenshot({ path: info.outputPath('drag.png') })
  await page.mouse.up()
  await expect(page.locator('#hint')).toHaveClass('dismiss')
  await expect.poll(async () => (await canvasState(page)).image === initial.image).toBe(true)
})

test('materials, pointer capture, keyboard, help and reset', async ({page}) => {
  const initial = await canvasState(page)
  await page.locator('#help').click()
  await expect(page.locator('#guide')).toBeVisible()
  await page.locator('#guide .wide').click()
  for (const mode of ['jelly', 'stretch', 'mochi']) {
    const material = page.locator('[data-mode=' + mode + ']')
    await material.click()
    await expect(material).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[aria-pressed=true]')).toHaveCount(1)
    await page.locator('canvas').focus()
    await page.keyboard.down('ArrowUp')
    await page.waitForTimeout(150)
    expect((await canvasState(page)).image).not.toBe(initial.image)
    await page.keyboard.up('ArrowUp')
    await page.locator('#reset').click()
    expect((await canvasState(page)).image).toBe(initial.image)
  }
  const bounds = (await page.locator('#stage').boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(0, 0, {steps: 5})
  await page.mouse.up()
  await expect.poll(async () => (await canvasState(page)).image === initial.image).toBe(true)
})

test('short phone, tablet and landscape fit without scrolling', async ({ page }, info) => {
  for (const [width, height] of [[320, 568], [375, 667], [768, 1024], [844, 390], [1024, 640]]) {
    await page.setViewportSize({width, height})
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const dimensions = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      return {
        body: document.documentElement.scrollWidth,
        controlsBottom: rect('.actions').bottom,
        hintTop: rect('#hint').top - rect('#stage').top,
        visible: rect('#hint').height > 0,
      }
    })
    expect(dimensions.body).toBeLessThanOrEqual(width)
    expect(dimensions.controlsBottom).toBeLessThanOrEqual(height)
    if (dimensions.visible) expect(dimensions.hintTop).toBeGreaterThan(0)
    await page.screenshot({path: info.outputPath('size-' + width + '.png')})
  }
})

test.describe('touch input', () => {
  test.use({ hasTouch: true })
  test('does not move the page', async ({ page }) => {
    const bounds = (await page.locator('#stage').boundingBox())!
    await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await expect(page.locator('#hint')).toHaveClass('dismiss')
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  })
})

test('software rendering works with WebGL disabled', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(type: string, options: unknown) {
        return type === 'webgl' ? null : Reflect.apply(original, this, [type, options])
      },
    })
  })
  await page.reload()
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  const initial = await canvasState(page)
  expect(initial.corner).toBe(0)
  expect(initial.center).toBe(255)
  await page.locator('canvas').focus()
  await page.keyboard.down('Space')
  await expect.poll(async () => (await canvasState(page)).image !== initial.image).toBe(true)
  await page.keyboard.up('Space')
  await expect.poll(async () => (await canvasState(page)).image === initial.image).toBe(true)
})
