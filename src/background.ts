import { surface, type Picture } from './image'

export type Background = { color: string; decorated: boolean }

const lavender = '#ddd3ff'
const colors = [
  ['ラベンダー', lavender], ['ピンク', '#ffc4db'], ['水色', '#b9e4ff'],
  ['ミント', '#b6f0dc'], ['クリーム', '#fff0b9'], ['ホワイト', '#ffffff'], ['ブラック', '#000000'],
]

export function backgroundSettings(onChange: (state: Background) => void) {
  const palette = document.getElementById('palette')!
  const picker = document.querySelector<HTMLInputElement>('#customColor')!
  const decorations = document.querySelector<HTMLInputElement>('#decorations')!
  const name = document.getElementById('colorName')!
  const state: Background = { color: lavender, decorated: true }
  try {
    const saved = localStorage.getItem('punimochi.color')
    if (saved && /^#[0-9a-f]{6}$/i.test(saved)) state.color = saved.toLowerCase()
    state.decorated = localStorage.getItem('punimochi.decorations') !== 'off'
  } catch { /* Storage may be disabled. */ }

  const buttons = colors.map(([label, color]) => {
    const button = document.createElement('button')
    button.title = button.ariaLabel = label
    button.style.backgroundColor = color
    button.style.color = color === '#000000' ? 'white' : 'var(--ink)'
    button.value = color
    button.onclick = () => { update(color); save() }
    palette.insertBefore(button, picker.parentElement)
    return button
  })

  function update(color: string) {
    state.color = color
    state.decorated = decorations.checked
    if (picker.value !== color) picker.value = color
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.value === color))
    const preset = buttons.find(button => button.value === color)
    name.textContent = preset?.title ?? color.toUpperCase()
    palette.classList.toggle('custom', !preset)
    palette.style.setProperty('--picked', preset ? 'white' : color)
    onChange(state)
  }

  function save() {
    try {
      localStorage.setItem('punimochi.color', state.color)
      localStorage.setItem('punimochi.decorations', state.decorated ? 'on' : 'off')
    } catch { /* Session only. */ }
  }

  decorations.checked = state.decorated
  picker.oninput = () => update(picker.value)
  picker.onchange = () => { update(picker.value); save() }
  decorations.onchange = () => { update(state.color); save() }
  update(state.color)
  return {
    state,
    restore() {
      decorations.checked = true
      update(lavender)
      save()
    },
  }
}

const star = new Image()
const clouds = new Image()
star.src = '/star.svg'
clouds.src = '/clouds.svg'
export const skyReady = Promise.allSettled([star.decode(), clouds.decode()])
const twinkle = new Path2D('M0 -.55 L.13 -.15 .5 0 .13 .15 0 .55 -.13 .15 -.5 0 -.13 -.15 Z')

// Paint the static sky once per change. The stage and square exports use
// the same artwork, with extra room at the sides on wide screens.
export function paintBackground(ctx: CanvasRenderingContext2D, { color, decorated }: Background) {
  const { width: w, height: h } = ctx.canvas
  ctx.fillStyle = color
  ctx.fillRect(0, 0, w, h)
  if (!decorated) return
  const gradient = ctx.createLinearGradient(0, 0, 0, h)
  gradient.addColorStop(0, color === lavender ? '#c8bdff' : '#6644dc16')
  gradient.addColorStop(.72, color === lavender ? color : '#6644dc00')
  gradient.addColorStop(1, color === lavender ? '#e4d7ff' : '#ffffff20')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, w, h)

  const wide = w / h > 1.5
  if (clouds.naturalWidth) {
    const height = h * (wide ? .35 : .25)
    const width = w * (wide ? 1 : 1.25)
    ctx.drawImage(clouds, (w - width) / 2, h - height, width, height)
  }
  const unit = Math.min(w, h)
  function sparkle(x: number, y: number, size: number, angle = 0) {
    ctx.save()
    ctx.translate(x * w, y * h)
    ctx.scale(size * unit, size * unit)
    if (angle && star.naturalWidth) {
      ctx.rotate(angle)
      ctx.drawImage(star, -.5, -.53, 1, 1.06)
    } else {
      ctx.fillStyle = color === '#ffffff' ? '#cbbcff' : 'white'
      ctx.fill(twinkle)
    }
    ctx.restore()
  }
  sparkle(wide ? .17 : .11, .27, .08, -.2)
  sparkle(wide ? .83 : .89, wide ? .64 : .78, .09, .2)
  sparkle(wide ? .8 : .86, wide ? .18 : .13, .046, .14)
  sparkle(wide ? .13 : .065, .18, .034)
  sparkle(wide ? .19 : .13, wide ? .64 : .78, .052)
  sparkle(wide ? .22 : .18, wide ? .68 : .81, .028)
  sparkle(wide ? .88 : .9, wide ? .24 : .27, .05)
  sparkle(wide ? .87 : .935, wide ? .56 : .71, .036)
  ctx.fillStyle = color === '#ffffff' ? '#cbbcff' : '#ffffffcc'
  for (const [x, y] of [[.08, .43], [.29, .15], [.24, .68], [.72, .79], [.76, .23], [.93, .36]]) {
    ctx.beginPath()
    ctx.arc(x * w, y * h, unit * .007, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function captureBackground(settings: Background, picture: Picture) {
  const size = 720
  const ctx = surface(size)
  paintBackground(ctx, settings)
  if (settings.decorated) {
    ctx.fillStyle = '#9061bd45'
    ctx.beginPath()
    ctx.ellipse(size / 2, (.495 + picture.height / 2) * size,
      picture.width * .49 * size, .035 * size, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  return ctx.canvas
}
