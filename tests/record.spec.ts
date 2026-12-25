import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function save(page: Page, info: TestInfo) {
  const waiting = page.waitForEvent('download', {timeout: 5000})
  await page.locator('#download').click()
  const download = await waiting
  const extension = download.suggestedFilename().split('.').pop()!
  const path = info.outputPath('clip.' + extension)
  await download.saveAs(path)
  const data = await readFile(path)
  expect(data.length).toBeGreaterThan(1000)
  if (extension === 'gif') expect(data.toString('ascii', 0, 6)).toMatch(/^GIF8/)
  if (extension === 'mp4') expect(data.toString('ascii', 4, 8)).toBe('ftyp')
  if (extension === 'webm') expect(data.readUInt32BE(0)).toBe(0x1a45dfa3)
  return extension
}

async function play(page: Page) {
  await page.goto('/')
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  await page.locator('#record').click()
  await expect(page.locator('#timer')).toBeVisible()
  await expect(page.locator('#settings')).toBeDisabled()
  const box = (await page.locator('#stage').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .72, box.y + box.height * .35, {steps: 10})
  await page.waitForTimeout(300)
  await page.mouse.up()
  await page.waitForTimeout(550)
}

test('preview, save movie and animated GIF, and close', async ({ page }, info) => {
  await play(page)
  await page.locator('#stop').click()
  await expect(page.locator('#preview')).toBeVisible()
  await expect(page.locator('#download')).toBeEnabled({timeout: 10000})
  if (await page.locator('#movie').isVisible()) {
    await expect.poll(() => page.locator('video').evaluate(el => el.videoWidth)).toBe(720)
    await expect.poll(() => page.locator('video').evaluate(el => el.currentTime)).toBeGreaterThan(0)
    await page.screenshot({path: info.outputPath('preview.png')})
    expect(await save(page, info)).toMatch(/^(mp4|webm)$/)
    await page.locator('#gif').click()
  }
  await expect(page.locator('#player img')).toBeVisible()
  await expect.poll(() => page.locator('#player img').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(384)
  expect(await save(page, info)).toBe('gif')
  await page.locator('#copy').click()
  await expect(page.locator('#exportStatus')).toContainText('コピー')
  await page.locator('#preview .close').click()
  await expect(page.locator('#preview')).toBeHidden()
  await expect(page.locator('#change')).toBeEnabled()
  await expect(page.locator('#settings')).toBeEnabled()
})

test('without MediaRecorder, discard and auto-stop after five seconds', async ({page}, info) => {
  await page.addInitScript(() => Object.defineProperty(window, 'MediaRecorder', {value: undefined}))
  await play(page)
  await page.locator('#cancel').click()
  await expect(page.locator('#preview')).toBeHidden()
  await page.locator('#record').click()
  await expect(page.locator('.actions button:visible')).toHaveText(['破棄', '停止'])
  await page.locator('#stage').click()
  await expect(page.locator('#preview')).toBeVisible({timeout: 7000})
  await expect(page.locator('#movie')).toBeHidden()
  await expect(page.locator('#player img')).toBeVisible({timeout: 10000})
  expect(await save(page, info)).toBe('gif')
})

test('file sharing is explicit and the save button survives cancellation', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true })
    Object.defineProperty(navigator, 'share', { value: async ({files}: ShareData) => {
      document.documentElement.dataset.attempt = files?.[0].name
      throw new DOMException('Cancelled', 'AbortError')
    } })
  })
  await play(page)
  await page.locator('#stop').click()
  await expect(page.locator('#share')).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-attempt')
  await page.locator('#share').click()
  await expect(page.locator('html')).toHaveAttribute('data-attempt', /^punimochi-.*\.(mp4|webm|gif)$/)
  await expect(page.locator('#download')).toBeEnabled()
  await expect(page.locator('#exportStatus')).toBeEmpty()
})
