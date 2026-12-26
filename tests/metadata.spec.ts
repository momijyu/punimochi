import { expect, test } from '@playwright/test'

test.use({ javaScriptEnabled: false })

test('link previews and icons work without JavaScript', async ({ page, request }) => {
  await page.goto('/')
  const meta = (key: string) =>
    page.locator(`head meta[property="${key}"], head meta[name="${key}"]`).getAttribute('content')
  const site = 'https://punimochi.momijyu.dev/'
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', site)
  expect(await meta('og:url')).toBe(site)
  expect(await meta('og:image')).toBe(site + 'ogp.png')
  expect(await meta('og:title')).toBe(await page.title())
  expect(await meta('og:description')).toBe(await meta('description'))
  expect(await meta('twitter:card')).toBe('summary_large_image')
  for (const key of ['title', 'description', 'image', 'image:alt']) {
    const content = await meta('og:' + key)
    expect(content).toBeTruthy()
    expect(await meta('twitter:' + key)).toBe(content)
  }
  expect(await meta('og:image:width')).toBe('1200')
  expect(await meta('og:image:height')).toBe('630')
  for (const [rel, href] of [['icon', '/favicon.svg'], ['icon', '/favicon.ico'], ['apple-touch-icon', '/apple-touch-icon.png']]) {
    await expect(page.locator(`head link[rel="${rel}"][href="${href}"]`)).toHaveCount(1)
    const icon = await request.get(href)
    expect(icon.ok()).toBeTruthy()
    expect(icon.headers()['content-type']).toMatch(/^image\//)
  }
  const image = await request.get('/ogp.png')
  expect(image.headers()['content-type']).toContain('image/png')
  const png = await image.body()
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})
