import { test, expect } from '@playwright/test'

for (const action of ['stay', 'dismiss', 'select'] as const) {
  test('late sample does not interfere with image dialog: ' + action, async ({ page }) => {
    let resume!: () => void
    const held = new Promise<void>(resolve => { resume = resolve })
    await page.route('**/nekomochi.svg', async route => {
      await held
      await route.continue()
    })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#record')).toBeDisabled()
    await page.locator('#change').click()
    await expect(page.locator('#images')).toBeVisible()
    if (action === 'dismiss') await page.locator('#images .close').click()
    if (action === 'select') {
      await page.locator('#file').setInputFiles('tests/fixtures/alpha-64x64.webp')
      await expect(page.locator('#images')).toBeHidden()
    }
    resume()
    await page.waitForLoadState('load')
    await expect(page.locator('#record')).toBeEnabled()
    if (action === 'stay') {
      await expect(page.locator('#images')).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await expect(page.locator('#toy')).toHaveAttribute('aria-label', action === 'select' ? /選んだ画像/ : /ねこもち/)
    await page.locator('#record').click()
    await expect(page.locator('#timer')).toBeVisible()
    await page.locator('#cancel').click()
  })
}

test('a previous dialog close cannot cancel a new image selection', async ({page}) => {
  await page.goto('/')
  await expect(page.locator('#record')).toBeEnabled()
  await page.locator('#change').click()
  await page.evaluate(() => {
    const dialog = document.querySelector<HTMLDialogElement>('#images')!
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }))
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      await closed
    }
    dialog.close()
    document.getElementById('change')!.click()
    document.getElementById('sample')!.click()
  })
  await expect(page.locator('#images')).toBeHidden()
  await expect(page.locator('#record')).toBeEnabled()
})

test('failed initial sample can be retried in place', async ({ page }) => {
  await page.route('**/nekomochi.svg', route => route.abort(), { times: 1 })
  await page.goto('/')
  await expect(page.locator('#loadStatus')).toContainText('読み込めません')
  await expect(page.locator('#record')).toBeDisabled()
  await expect(page.locator('#hint')).toBeHidden()
  await page.locator('#retry').click()
  await expect(page.locator('#record')).toBeEnabled()
  await expect(page.locator('#loading')).toBeHidden()
  await expect(page.locator('#hint')).toBeVisible()
})

test('WebGL link failure falls back to an interactive 2D canvas', async ({page}) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(type: string, options: unknown) {
        if (type !== 'webgl') return Reflect.apply(original, this, [type, options])
        this.dataset.attempted = 'true'
        return {
          createProgram() {}, createShader() {}, shaderSource() {}, compileShader() {},
          attachShader() {}, deleteShader() {}, linkProgram() {}, getProgramParameter: () => false,
        }
      },
    })
  })
  await page.goto('/')
  const toy = page.locator('#toy')
  await expect(page.locator('#record')).toBeEnabled()
  await expect(toy).toHaveAttribute('data-attempted', 'true')
  expect(await toy.evaluate((c: HTMLCanvasElement) => !!c.getContext('2d'))).toBe(true)
  await toy.press('Space')
  await expect(page.locator('#hint')).toHaveClass('dismiss')
})
