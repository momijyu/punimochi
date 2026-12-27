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
  const postX = page.locator('#postX')
  await expect(postX).toHaveText(/Xで投稿する/)
  const href = await postX.getAttribute('href')
  expect(href).toBe('https://x.com/intent/tweet?text=' + encodeURIComponent('画像をもちもちにしてみた！\n#ぷにもち\n\nhttps://x.com/momijyu_/status/2137059912056471994'))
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
    Object.defineProperty(navigator, 'share', { value: async ({files, text}: ShareData) => {
      document.documentElement.dataset.attempt = files?.[0].name
      document.documentElement.dataset.shareText = text ?? ''
      throw new DOMException('Cancelled', 'AbortError')
    } })
  })
  await play(page)
  await page.locator('#stop').click()
  await expect(page.locator('#share')).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-attempt')
  await page.locator('#share').click()
  await expect(page.locator('html')).toHaveAttribute('data-attempt', /^punimochi-.*\.(mp4|webm|gif)$/)
  await expect(page.locator('html')).toHaveAttribute(
    'data-share-text',
    '画像をもちもちにしてみた！\n#ぷにもち\n\nhttps://x.com/momijyu_/status/2137059912056471994',
  )
  await expect(page.locator('#download')).toBeEnabled()
  await expect(page.locator('#exportStatus')).toBeEmpty()
})

test('last clip survives closing, changing images and cancelling a new recording', async ({page}, info) => {
  await play(page)
  await page.locator('#stop').click()
  await expect(page.locator('#download')).toBeEnabled({timeout: 10000})
  if (await page.locator('#movie').isVisible()) await page.locator('#gif').click()
  await expect(page.locator('#gif')).toHaveAttribute('aria-pressed', 'true', {timeout: 10000})
  const gif = page.locator('#player img')
  const first = await gif.evaluate((img: HTMLImageElement) => img.src)
  await save(page, info)
  const file = await readFile(info.outputPath('clip.gif'))
  await page.mouse.click(3, 3)
  await expect(page.locator('#preview')).toBeHidden()
  await expect(gif).not.toHaveAttribute('src', first)
  const reopen = page.getByRole('button', {name: '前の録画'})
  await expect(reopen).toBeVisible()
  await page.screenshot({path: info.outputPath('last-recording.png')})
  await page.locator('#change').click()
  await page.locator('#file').setInputFiles('tests/fixtures/alpha-64x64.webp')
  await expect(page.locator('#images')).toBeHidden()
  await page.locator('#record').click()
  await expect(reopen).toBeHidden()
  await page.locator('#cancel').click()
  await reopen.click()
  await expect(gif).toBeVisible()
  expect(await save(page, info)).toBe('gif')
  expect((await readFile(info.outputPath('clip.gif'))).equals(file)).toBe(true)
  await page.locator('#preview .close').click()
  await reopen.click()
  page.once('dialog', d => d.accept())
  await page.locator('#forget').click()
  await expect(page.locator('#preview')).toBeHidden()
  await expect(reopen).toHaveCount(0)
})

test('immediately reopening the preview keeps playback and saving available', async ({page}, info) => {
  await play(page)
  await page.locator('#stop').click()
  await expect(page.locator('#download')).toBeEnabled({timeout: 10000})
  const ext = await save(page, info)
  const original = await readFile(info.outputPath('clip.' + ext))
  // A double click on the backdrop can hit "前の録画" before close is dispatched.
  await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>('#preview')!
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }))
    dialog.close()
    document.getElementById('lastRecording')!.click()
    await closed
  })
  await expect(page.locator('#preview')).toBeVisible()
  await expect(page.locator('#player [src]:visible')).toHaveCount(1)
  expect(await save(page, info)).toBe(ext)
  expect((await readFile(info.outputPath('clip.' + ext))).equals(original)).toBe(true)
})

test('keyboard recording returns focus and replaces the previous completed clip', async ({page}) => {
  await page.goto('/')
  const record = page.locator('#record')
  await expect(record).toBeEnabled()
  const names: string[] = []
  for (let i = 0; i < 2; i++) {
    await record.press('Enter')
    await expect(page.locator('#toy')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(350)
    await page.locator('#stop').press('Enter')
    await expect(page.locator('#download')).toBeEnabled({timeout: 10000})
    const download = page.waitForEvent('download')
    await page.locator('#download').click()
    names.push((await download).suggestedFilename())
    await page.keyboard.press('Escape')
    await expect(record).toBeFocused()
  }
  expect(names[0]).not.toBe(names[1])
  await page.locator('#lastRecording').click()
  const download = page.waitForEvent('download')
  await page.locator('#download').click()
  expect((await download).suggestedFilename()).toBe(names[1])
})

test('GIF can be retried after worker message failure without recording again', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'MediaRecorder', {value: undefined})
    const RealWorker = window.Worker
    let failed = false
    window.Worker = class extends RealWorker {
      postMessage(...args: Parameters<Worker['postMessage']>) {
        if (failed) return super.postMessage(...args)
        failed = true
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('messageerror')))
      }
    }
  })
  await page.goto('/')
  await page.locator('#record').click()
  await page.locator('#stop').click()
  await expect(page.locator('#exportStatus')).toContainText('録画は残っています')
  await page.locator('#gif').click()
  await expect(page.locator('#download')).toBeEnabled()
  await expect(page.locator('#player img')).toBeVisible()
})

test('GIF timing follows the stop time through missed paints and a short final frame', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, 'MediaRecorder', {value: undefined}))
  await page.goto('/')
  await expect(page.locator('#record')).toBeEnabled()
  await page.evaluate(() => {
    const start = performance.now()
    let now = start
    const delays: number[] = []
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (data, ...args) {
      delays.push(data.delay)
      document.documentElement.dataset.delays = JSON.stringify(delays)
      Reflect.apply(send, this, [data, ...args])
    }
    const raf = window.requestAnimationFrame
    let next: FrameRequestCallback
    window.requestAnimationFrame = cb => { next = cb; return 1 }
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now })
    try {
      document.getElementById('record')!.click()
      // Four long stalls, then fast refreshes before stopping between paints.
      for (const time of [1000, 2000, 3000, 4000, 4010, 4020, 4030, 4040, 4050, 4060, 4070, 4080]) {
        now = start + time
        next!(now)
      }
      now = start + 4100
      document.getElementById('stop')!.click()
    } finally {
      window.requestAnimationFrame = raf
      Reflect.deleteProperty(performance, 'now')
    }
  })
  await expect(page.locator('#download')).toBeEnabled({timeout: 10000})
  const delays = JSON.parse((await page.locator('html').getAttribute('data-delays'))!)
  expect(delays).toEqual([1000, 1000, 1000, 1000, 100])
})

test('a stalled GIF worker times out without losing the clip', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'MediaRecorder', {value: undefined})
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function () {
      // Simulate a worker which accepts a frame but never acknowledges it.
      Worker.prototype.postMessage = post
    }
  })
  await page.goto('/')
  await page.locator('#record').click()
  await page.locator('#stop').click()
  await expect(page.locator('#processing')).toContainText('%')
  await expect(page.locator('#exportStatus')).toContainText('録画は残っています', {timeout: 15000})
  await page.locator('#preview .close').click()
  await page.locator('#lastRecording').click()
  await expect(page.locator('#download')).toBeEnabled()
  await expect(page.locator('#player img')).toBeVisible()
})
