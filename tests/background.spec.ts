import { expect, test, type Page } from '@playwright/test'

// Sample the sky, left star (in square exports), then the near and far clouds.
async function pixels(page: Page, selector: string) {
  return page.locator(selector).evaluate(element => {
    if (element instanceof HTMLVideoElement && element.readyState < 2) return []
    if (element instanceof HTMLImageElement && !element.naturalWidth) return []
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.canvas.width = ctx.canvas.height = 200
    ctx.drawImage(element as CanvasImageSource, 0, 0, 200, 200)
    const wide = element instanceof HTMLCanvasElement && element.width / element.height > 1.5
    return [[100, 22], [22, 54], [8, 196], [8, wide ? 144 : 172]].map(([x, y]) =>
      Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)))
  })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  await page.locator('#settings').click()
})

test('both cloud layers follow the sky color and stay distinct on white and black', async ({ page }) => {
  const clouds = async () => (await pixels(page, '#sky')).slice(2)
  expect(await clouds()).toEqual([[255, 250, 255], [238, 230, 255]])
  for (const [name, dominant, weakest] of [
    ['ピンク', 0, 1], ['水色', 2, 0], ['ミント', 1, 0], ['クリーム', 0, 2],
  ] as const) {
    await page.getByRole('button', { name, exact: true }).click()
    const [near, far] = await clouds()
    expect(near[dominant]).toBeGreaterThan(near[weakest])
    expect(far[dominant]).toBeGreaterThan(far[weakest])
    expect(near[weakest]).toBeGreaterThan(far[weakest])
  }
  await page.locator('#customColor').fill('#13705c')
  for (const [red, green, blue] of await clouds()) {
    expect(green).toBeGreaterThan(blue)
    expect(blue).toBeGreaterThan(red)
  }
  for (const name of ['ホワイト', 'ブラック']) {
    await page.getByRole('button', { name }).click()
    const [[near], [far]] = await clouds()
    expect(near - far).toBeGreaterThan(12)
    if (name === 'ホワイト') expect(far).toBeLessThan(240)
    else expect(near).toBeLessThan(128)
  }
})

test('seven colors, custom color, plain background, persistence and restore', async ({ page, hasTouch }, info) => {
  const toggle = page.getByRole('switch', { name: '星と雲' })
  const picker = page.getByLabel('好きな色を選ぶ')
  const selected = page.locator('#palette button[aria-pressed=true]')
  await expect(toggle).toBeChecked()
  await expect(selected).toHaveAccessibleName('ラベンダー')
  if (hasTouch) await toggle.tap()
  else await toggle.click()
  await expect(page.locator('#shadow')).toBeHidden()
  for (const name of ['ピンク', '水色', 'ミント', 'クリーム', 'ホワイト', 'ブラック', 'ラベンダー']) {
    const preset = page.getByRole('button', { name, exact: true })
    if (hasTouch) await preset.tap()
    else await preset.click()
    await expect(selected).toHaveAccessibleName(name)
    await expect(page.locator('#colorName')).toHaveText(name)
    const rgb = (await picker.inputValue()).slice(1).match(/../g)!.map(pair => parseInt(pair, 16))
    expect(await pixels(page, '#sky')).toEqual(Array(4).fill(rgb))
  }
  await picker.fill('#13705c')
  await expect(page.locator('#colorName')).toHaveText('#13705C')
  await expect(selected).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#scene')).toHaveAttribute('style', /--size/)
  await page.locator('#settings').click()
  await expect(toggle).not.toBeChecked()
  await expect(picker).toHaveValue('#13705c')
  expect(await pixels(page, '#sky')).toEqual(Array(4).fill([19, 112, 92]))
  await page.screenshot({path: info.outputPath('custom.png')})
  await page.locator('#restore').click()
  await expect(toggle).toBeChecked()
  await expect(selected).toHaveAccessibleName('ラベンダー')
  await expect(page.locator('#shadow')).toBeVisible()
  await page.reload()
  await page.locator('#settings').click()
  await expect(toggle).toBeChecked()
  await expect(selected).toHaveAccessibleName('ラベンダー')
})

test('movie and GIF share the chosen background with or without decorations', async ({ page }, info) => {
  for (const decorated of [true, false]) {
    if (decorated) await page.getByRole('button', { name: 'ピンク' }).click()
    else {
      await page.locator('#settings').click()
      await page.locator('#decorations').uncheck()
      await page.locator('#customColor').fill('#13705c')
    }
    await page.locator('#settings').click()
    await page.screenshot({path: info.outputPath(decorated ? 'pink.png' : 'plain.png')})
    await page.locator('#record').click()
    await expect(page.locator('#count')).not.toHaveText('5.0')
    await page.locator('#stop').click()
    await expect(page.locator('#download')).toBeEnabled()
    const hasVideo = await page.locator('#player video').isVisible()
    for (const selector of hasVideo ? ['video', 'img'] : ['img']) {
      if (selector === 'img' && hasVideo) await page.locator('#gif').click()
      await expect(page.locator('#player ' + selector)).toBeVisible()
      await expect.poll(async () => (await pixels(page, '#player ' + selector)).length).toBe(4)
      const samples = await pixels(page, '#player ' + selector)
      // Allow for video compression and the limited GIF palette.
      const expected = decorated ? [[244, 186, 219], [255, 220, 104], [255, 247, 250], [255, 223, 235]]
        : Array(4).fill([19, 112, 92])
      for (let i = 0; i < expected.length; i++) {
        for (let c = 0; c < 3; c++) expect(Math.abs(samples[i][c] - expected[i][c])).toBeLessThan(20)
      }
    }
    await page.locator('#preview .close').click()
  }
})

test('changing decorations in a second tab keeps the color saved in the first', async ({page, context}) => {
  const second = await context.newPage()
  await second.goto('/')
  await second.locator('#settings').click()
  await page.getByRole('button', {name: '水色'}).click()
  await second.getByRole('switch', {name: '星と雲'}).click()
  await second.close()
  await page.reload()
  await page.locator('#settings').click()
  await expect(page.locator('#colorName')).toHaveText('水色')
  await expect(page.locator('#decorations')).not.toBeChecked()
})
