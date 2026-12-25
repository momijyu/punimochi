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

  test('two fingers stretch both cheeks, then either one can keep pulling', async ({ page, browserName }, info) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const box = (await page.locator('canvas').boundingBox())!
    const initial = await canvasState(page)
    const finger = (id: number, x: number) => ({ id, x: box.x + x * box.width, y: box.y + .56 * box.height })
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
    // WebKit's Playwright touchscreen has only single taps. Deliver equivalent
    // pointer events there, bypassing capture for untrusted test events.
    if (!cdp) await page.locator('#stage').evaluate(el => { el.setPointerCapture = () => {} })
    let last: ReturnType<typeof finger>[] = []
    async function touch(...points: ReturnType<typeof finger>[]) {
      const ending = points.length < last.length
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: ending ? 'touchEnd' : points.length > last.length ? 'touchStart' : 'touchMove',
          touchPoints: ending ? last.filter(p => !points.some(next => next.id === p.id)) : points,
        })
      } else {
        for (const point of ending ? last : points) {
          if (ending && points.some(p => p.id === point.id)) continue
          const type = ending ? 'pointerup' : last.some(p => p.id === point.id) ? 'pointermove' : 'pointerdown'
          await page.locator('#stage').dispatchEvent(type, {
            pointerId: point.id, pointerType: 'touch', button: 0,
            clientX: point.x, clientY: point.y, isPrimary: point.id === 1,
          })
        }
      }
      last = points
    }
    const edges = () => page.locator('canvas').evaluate(canvas => {
      const c = document.createElement('canvas').getContext('2d')!
      c.canvas.width = c.canvas.height = 128
      c.drawImage(canvas, 0, 0, 128, 128)
      const alpha = (x: number) => c.getImageData(x, 72, 1, 1).data[3] > 128
      return [alpha(19), alpha(108)]
    })
    expect(await edges()).toEqual([false, false])
    await touch(finger(1, .34))
    await touch(finger(1, .34), finger(2, .66))
    await touch(finger(1, .14), finger(2, .86))
    await expect.poll(edges).toEqual([true, true])
    await page.screenshot({path: info.outputPath('two-fingers.png')})
    await touch(finger(2, .86))
    await expect.poll(edges).toEqual([false, true])
    await touch(finger(2, .23))
    await expect.poll(edges).toEqual([true, false])
    await touch()
    await expect.poll(async () => (await canvasState(page)).image === initial.image).toBe(true)
    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1)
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
