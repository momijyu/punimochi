import { test, expect } from '@playwright/test'
import { Motion } from '../src/motion'

test('the slider changes the release without changing the pull', () => {
  function sample(level: number) {
    const motion = new Motion()
    motion.wobble = level
    const center = { x: .5, y: .5 }
    motion.press(center)
    motion.move({ x: .5, y: .34 })
    motion.step(.05)
    const held = motion.source(center).y
    motion.release()
    let previous = held, bounces = 0
    for (let frame = 0; frame < 240 && motion.active; frame++) {
      motion.step(1 / 60)
      const y = motion.source(center).y
      if ((y - .5) * (previous - .5) < 0) bounces++
      previous = y
    }
    expect(motion.active).toBe(false)
    return { held, bounces }
  }
  const soft = sample(0), normal = sample(50), strong = sample(100)
  expect(soft.held).toEqual(normal.held)
  expect(strong.held).toEqual(normal.held)
  expect(soft.bounces).toBe(0)
  expect(normal.bounces).toBeGreaterThan(0)
  expect(strong.bounces).toBeGreaterThan(normal.bounces)
})

test('adjust, preview, remember, and restore wobble', async ({ page }, info) => {
  await page.goto('/')
  const button = page.locator('#settings')
  const menu = page.locator('#tuning')
  const slider = page.getByRole('slider', { name: 'ぷるぷる度' })
  const toy = page.locator('canvas#toy')
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  const initial = await toy.evaluate(canvas => canvas.toDataURL())
  await expect(menu).toBeHidden()
  await button.click()
  await expect(slider).toHaveValue('50')
  await slider.press('End')
  await expect(page.locator('#amount')).toHaveText('100')
  await expect.poll(() => toy.evaluate((canvas, before) => canvas.toDataURL() !== before, initial)).toBe(true)
  await slider.press('Escape')
  await expect(menu).toBeHidden()
  await expect(button).toBeFocused()
  await page.locator('#reset').click()
  await page.reload()
  await button.click()
  await expect(slider).toHaveValue('100')
  await slider.press('Home')
  await expect(page.locator('#amount')).toHaveText('0')
  await page.locator('#restore').click()
  await expect(slider).toHaveValue('50')
  await page.screenshot({path: info.outputPath('menu.png')})
  await page.locator('#stage').click()
  await expect(menu).toBeHidden()
  await page.reload()
  await button.click()
  await expect(slider).toHaveValue('50')
  await button.click()
  await expect(menu).toBeHidden()
})

test('menu fits narrow screens and can be adjusted by touch', async ({ page, hasTouch }, info) => {
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[320,568], [375,667], [425,844], [460,800], [568,320], [844,390]]) {
    await page.setViewportSize({width, height})
    await page.locator('#settings').click()
    const menu = (await page.locator('#tuning').boundingBox())!
    expect(menu.x).toBeGreaterThan(0)
    expect(menu.x + menu.width).toBeLessThan(width)
    expect(menu.y + menu.height).toBeLessThan(height)
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width)
    const range = (await page.locator('#wobble').boundingBox())!
    const x = range.x + range.width * .8, y = range.y + range.height * .5
    if (hasTouch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect.poll(async () => Number(await page.locator('#wobble').inputValue())).toBeGreaterThan(70)
    const gloss = (await page.locator('#gloss').boundingBox())!
    const point = [gloss.x + gloss.width * .3, gloss.y + gloss.height * .5] as const
    if (hasTouch) await page.touchscreen.tap(...point)
    else await page.mouse.click(...point)
    await expect.poll(async () => Number(await page.locator('#gloss').inputValue())).toBeLessThan(40)
    if (height > width) {
      const canvas = (await page.locator('#toy').boundingBox())!
      expect(canvas.y + canvas.height * .25).toBeGreaterThan(menu.y + menu.height)
    } else {
      const reset = (await page.locator('#reset').boundingBox())!
      expect(reset.y).toBeGreaterThan(menu.y + menu.height)
    }
    await page.screenshot({path: info.outputPath('menu-' + width + '.png')})
    if (width > height) {
      await page.locator('#record').click()
      await expect(page.locator('#timer')).toBeVisible({timeout: 1500})
      await expect(page.locator('#tuning')).toBeHidden()
      await page.locator('#cancel').click()
    } else {
      await page.locator('#settings').click()
    }
  }
})

test('flicks between paints retain their direction and converge at low frame rates', () => {
  function flick(x: number, fps: number) {
    const m = new Motion()
    const center = {x: .5, y: .5}
    m.press(center)
    m.move({x, y: .5})
    m.release()
    m.step(1 / 60)
    const u = m.source(center).x
    let frames = 0
    while (m.active && frames < fps * 3) {
      m.step(1 / fps)
      frames++
    }
    expect(m.active).toBe(false)
    return {u, seconds: frames / fps}
  }
  const tap = flick(.5, 60)
  const right = flick(.75, 60)
  const left = flick(.25, 60)
  // The mesh stores inverse texture coordinates.
  expect(right.u).toBeLessThan(tap.u - .005)
  expect(left.u).toBeGreaterThan(tap.u + .005)
  expect(Math.abs(flick(.75, 10).seconds - right.seconds)).toBeLessThan(.15)
})

test('previewing settings does not dismiss the initial hint', async ({page}) => {
  await page.goto('/')
  await expect(page.locator('#record')).toBeEnabled()
  await page.locator('#settings').click()
  await page.locator('#restore').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('#hint')).toHaveCSS('opacity', '1')
  await page.locator('#toy').press('ArrowRight')
  await expect(page.locator('#hint')).toHaveClass('dismiss')
})
