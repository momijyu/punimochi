import { expect, test } from '@playwright/test'

test.use({ javaScriptEnabled: false })

test('link previews and icons work without JavaScript', async ({ page, baseURL, request }) => {
  await page.goto('/')
  const meta = (key: string) =>
    page.locator(`head meta[property="${key}"], head meta[name="${key}"]`).getAttribute('content')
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
  const path = new URL((await meta('og:image'))!, baseURL).pathname
  expect(path).toBe('/ogp.png')
  for (const [rel, href] of [['icon', '/favicon.svg'], ['icon', '/favicon.ico'], ['apple-touch-icon', '/apple-touch-icon.png']]) {
    await expect(page.locator(`head link[rel="${rel}"][href="${href}"]`)).toHaveCount(1)
    const icon = await request.get(href)
    expect(icon.ok()).toBeTruthy()
    expect(icon.headers()['content-type']).toMatch(/^image\//)
  }
  const image = await request.get(path)
  expect(image.headers()['content-type']).toContain('image/png')
  const png = await image.body()
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})
