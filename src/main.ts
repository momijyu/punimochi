import { loadPicture, type Picture } from './image'
import { maskSize } from './gloss'
import { Motion, type Point } from './motion'
import { Renderer } from './renderer'
import { Recording, duration } from './recording'
import { preview } from './preview'
import { soundSettings } from './sound'
import { backgroundSettings, paintBackground, skyReady, type Background } from './background'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const stage = $('stage')
const sky = $<HTMLCanvasElement>('sky')
const scene = $('scene')
const hint = $('hint')
const images = $<HTMLDialogElement>('images')
const guide = $<HTMLDialogElement>('guide')
const settings = $<HTMLButtonElement>('settings')
const tuning = $('tuning')
const file = $<HTMLInputElement>('file')
const recordButton = $<HTMLButtonElement>('record')
const motion = new Motion()
const renderer = new Renderer($<HTMLCanvasElement>('toy'), motion.uv)
const canvas = renderer.canvas
let picture: Picture | undefined
let pressedKey = ''
let recording: Recording | undefined
let limitTimer = 0
let toastTimeout = 0

function notify(message: string) {
  $('notice').textContent = message
  clearTimeout(toastTimeout)
  toastTimeout = window.setTimeout(() => { $('notice').textContent = '' }, 2400)
}

function showBackground(state: Background) {
  const scale = Math.min(2, devicePixelRatio)
  const width = Math.round(stage.clientWidth * scale)
  const height = Math.round(stage.clientHeight * scale)
  if (sky.width !== width || sky.height !== height) {
    sky.width = width
    sky.height = height
  }
  $('shadow').hidden = !state.decorated
  paintBackground(sky.getContext('2d')!, state)
}

const background = backgroundSettings(showBackground)
const sound = soundSettings($<HTMLInputElement>('sound'), notify)
function layout() {
  showBackground(background.state)
  if (!picture) return
  const size = Math.min(stage.clientWidth * 1.2, stage.clientHeight * 1.18)
  scene.style.setProperty('--size', size + 'px')
  scene.style.setProperty('--image-h', picture.height * 100 + '%')
  scene.style.setProperty('--image-w', picture.width * 100 + '%')
  renderer.resize(size)
  renderer.paint(motion.uv)
}

function reset() {
  release()
  motion.reset()
  if (picture) renderer.paint(motion.uv)
}

function replace(next: Picture) {
  renderer.load(next)
  picture = next
  reset()
  layout()
  $('loading').hidden = true
  recordButton.disabled = false
  $<HTMLButtonElement>('reset').disabled = false
  hint.hidden = false
  hint.classList.remove('dismiss')
  canvas.setAttribute('aria-label', (next.sample ? 'ねこもち' : '選んだ画像') + '。指で押したり、2本指で伸ばしたりできます。キーボードではスペースキーと矢印キーで操作できます。')
}

let frame = 0
let last = 0
function tick(now: number) {
  frame = 0
  const dt = Math.max(.001, (now - last) / 1000)
  last = now
  if (motion.active) {
    motion.step(dt)
    renderer.paint(motion.uv)
  }
  if (recording) {
    const remaining = recording.capture(renderer, motion.uv, now)
    $('count').textContent = (remaining / 1000).toFixed(1)
    if (remaining <= 0) finish()
  }
  if (motion.active || recording) frame = requestAnimationFrame(tick)
}

function animate() {
  if (!frame) {
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
}

function position(e: PointerEvent): Point {
  const bounds = canvas.getBoundingClientRect()
  return { x: (e.clientX - bounds.left) / bounds.width, y: (e.clientY - bounds.top) / bounds.height }
}

function hits(point: Point) {
  if (!picture || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return false
  const { x, y } = motion.source(point)
  const a = Math.floor(x * maskSize), b = Math.floor(y * maskSize)
  // A narrow tolerance around visible pixels makes fine lines easier to grab.
  for (let j = b - 4; j <= b + 4; j++) {
    for (let i = a - 4; i <= a + 4; i++) {
      if (picture.alpha[(j * maskSize + i) * 4 + 3] > 0) return true
    }
  }
  return false
}

function press(point: Point, id?: number) {
  hint.classList.add('dismiss')
  motion.press(point, id)
  animate()
  sound.press(recording?.soundOutput)
}

function release() {
  for (const id of motion.ids) {
    if (id >= 0 && stage.hasPointerCapture(id)) stage.releasePointerCapture(id)
  }
  pressedKey = ''
  motion.release()
  stage.style.cursor = ''
}

stage.addEventListener('pointerdown', e => {
  if (motion.count >= 2 || pressedKey || e.button !== 0) return
  const point = position(e)
  if (!hits(point)) return
  e.preventDefault()
  stage.setPointerCapture(e.pointerId)
  stage.style.cursor = 'grabbing'
  press(point, e.pointerId)
})
stage.addEventListener('pointermove', e => {
  const point = position(e)
  if (motion.holds(e.pointerId)) motion.move(point, e.pointerId)
  else if (!motion.count) stage.style.cursor = hits(point) ? 'grab' : ''
})
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  stage.addEventListener(event, e => {
    if (event === 'pointerup' && motion.holds(e.pointerId)) {
      motion.move(position(e), e.pointerId)
      sound.bounce(motion.pullDistance(e.pointerId), motion.wobble, recording?.soundOutput)
    }
    motion.release(e.pointerId)
    if (!motion.count) stage.style.cursor = ''
  })
}
stage.addEventListener('contextmenu', e => e.preventDefault())
window.addEventListener('blur', release)
new ResizeObserver(() => { release(); layout() }).observe(stage)

const keys: Record<string, [number, number]> = {
  Space: [0, 0], ArrowLeft: [-.25, 0], ArrowRight: [.25, 0], ArrowUp: [0, -.25], ArrowDown: [0, .25],
}
canvas.addEventListener('keydown', e => {
  if (!(e.code in keys)) return
  e.preventDefault()
  if (e.repeat || motion.count || !picture) return
  pressedKey = e.code
  press({ x: .5, y: .5 })
  const [dx, dy] = keys[e.code]
  motion.move({ x: .5 + dx, y: .5 + dy })
})
canvas.addEventListener('keyup', e => {
  if (!pressedKey || pressedKey !== e.code) return
  sound.bounce(motion.pullDistance(), motion.wobble, recording?.soundOutput)
  release()
})
canvas.addEventListener('blur', () => { if (pressedKey) release() })

function showSettings(open: boolean) {
  tuning.hidden = !open
  settings.setAttribute('aria-expanded', String(open))
  settings.title = settings.ariaLabel = open ? '設定を閉じる' : tuning.ariaLabel!
}

settings.onclick = () => showSettings(tuning.hidden)
function dismissSettings(event: Event) {
  const target = event.target
  if (tuning.hidden || !(target instanceof Node) || settings.contains(target) || tuning.contains(target)) return
  // In landscape the menu moves the action buttons. Finish the click before
  // changing their positions so pointerup lands on the original button.
  if (event.type !== 'click' && target instanceof Element && target.closest('.actions')) return
  showSettings(false)
}
document.addEventListener('pointerdown', dismissSettings, true)
document.addEventListener('focusin', dismissSettings)
document.addEventListener('click', dismissSettings, true)
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || tuning.hidden) return
  showSettings(false)
  settings.focus()
})

function bindSlider(id: string, output: string, apply: (value: number) => void, preview?: () => void) {
  const input = $<HTMLInputElement>(id)
  const key = 'punimochi.' + id
  function update() {
    $(output).textContent = input.value
    input.style.setProperty('--level', input.value + '%')
    apply(input.valueAsNumber)
  }
  function save() {
    try { localStorage.setItem(key, input.value) } catch { /* Session only. */ }
    preview?.()
  }
  try {
    const saved = localStorage.getItem(key)
    if (saved !== null && /^([0-9]{1,2}|100)$/.test(saved)) input.value = saved
  } catch { /* Storage may be disabled. */ }
  update()
  input.oninput = update
  input.onchange = save
  return () => {
    input.value = input.defaultValue
    update()
    save()
  }
}

const restoreGloss = bindSlider('gloss', 'shine', value => {
  renderer.gloss = value / 100
  if (picture) renderer.paint(motion.uv)
})
const restoreWobble = bindSlider('wobble', 'amount', value => { motion.wobble = value }, () => {
  if (!picture || motion.count || recording || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  // Replay the same short pull for each setting so the rebound is easy to compare.
  motion.reset()
  motion.press({ x: .5, y: .5 })
  motion.move({ x: .5, y: .34 })
  motion.step(.05)
  motion.release()
  animate()
})
$('restore').onclick = () => {
  sound.restore()
  background.restore()
  restoreGloss()
  restoreWobble()
}

$('reset').onclick = () => { reset(); notify('元の形に戻しました') }
$('help').onclick = () => guide.showModal()
let request = 0
$('change').onclick = () => {
  // The previous dialog's close event can arrive after this one opens.
  // Invalidate old selections here and check images.open when decoding ends.
  request++
  $('uploadStatus').textContent = ''
  images.showModal()
}
for (const dialog of document.querySelectorAll('dialog')) {
  for (const button of dialog.querySelectorAll('button.close')) {
    button.addEventListener('click', () => dialog.close())
  }
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (e.clientX < rect.left || e.clientY < rect.top || e.clientX > rect.right || e.clientY > rect.bottom) dialog.close()
  })
}

// The initial sample is independent of the file dialog. Dismissing the
// dialog cancels only a pending selection, never the initial sample.
async function loadSample() {
  $('retry').hidden = true
  $('loadStatus').textContent = 'ねこもちを読み込み中…'
  try {
    const [sample] = await Promise.all([loadPicture(), skyReady])
    if (!picture) replace(sample)
  } catch {
    if (picture) return
    $('loadStatus').textContent = 'ねこもちを読み込めませんでした。'
    $('retry').hidden = false
  }
}
$('retry').onclick = loadSample
void loadSample()

async function changeImage(selected?: File) {
  const token = ++request
  $('uploadStatus').textContent = '読み込み中…'
  try {
    const [image] = await Promise.all([loadPicture(selected), skyReady])
    if (token !== request || !images.open) return
    replace(image)
    images.close()
  } catch (error) {
    if (token !== request || !images.open) return
    const message = error instanceof Error && !(error instanceof DOMException || error instanceof RangeError)
      ? error.message : '画像を読み込めませんでした。別のファイルで試してね。'
    $('uploadStatus').textContent = message
  }
}
$('choose').onclick = () => file.click()
$('sample').onclick = () => changeImage()
file.onchange = () => {
  if (file.files?.[0]) changeImage(file.files[0])
  file.value = ''
}

function recordingUI(on: boolean) {
  for (const id of ['reset', 'record']) $(id).hidden = on
  for (const id of ['timer', 'stop', 'cancel']) $(id).hidden = !on
  for (const id of ['change', 'help', 'settings']) $<HTMLButtonElement>(id).disabled = on
  if (on) {
    showSettings(false)
    hint.classList.add('dismiss')
  }
}

function finish(discard = false) {
  if (!recording) return
  const clip = recording
  recording = undefined
  clearTimeout(limitTimer)
  release()
  recordingUI(false)
  recordButton.focus({ preventScroll: true })
  if (discard) {
    clip.dispose()
    notify('録画を破棄しました')
  } else {
    preview(clip, document.hidden)
  }
}

recordButton.onclick = event => {
  if (!picture || recording) return
  const audio = sound.context()
  recording = new Recording(picture, renderer.gloss, background.state, audio)
  if (audio && !recording.hasSound) notify('この環境では録画は無音になります。')
  recording.capture(renderer, motion.uv, performance.now())
  $('count').textContent = (duration / 1000).toFixed(1)
  recordingUI(true)
  if (event.detail === 0) canvas.focus({ preventScroll: true })
  limitTimer = window.setTimeout(() => finish(), duration)
  animate()
}
$('cancel').onclick = () => finish(true)
$('stop').onclick = () => finish()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { release(); finish(); sound.quiet() }
})
