import { loadPicture, type Picture } from './image'
import { Motion, type Mode, type Point } from './motion'
import { Renderer } from './renderer'
import { Recording, duration } from './recording'
import { preview } from './preview'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const stage = $('stage')
const canvas = $<HTMLCanvasElement>('toy')
const scene = $('scene')
const hint = $('hint')
const images = $<HTMLDialogElement>('images')
const guide = $<HTMLDialogElement>('guide')
const file = $<HTMLInputElement>('file')
const motion = new Motion()
const renderer = new Renderer(canvas, motion.uv)
let picture: Picture
let pointer: number | undefined
let pressedKey = ''
let recording: Recording | undefined
let limitTimer = 0
let toastTimeout = 0

function notify(message: string) {
  $('notice').textContent = message
  clearTimeout(toastTimeout)
  toastTimeout = window.setTimeout(() => { $('notice').textContent = '' }, 2400)
}

function layout() {
  if (!picture) return
  const size = Math.min(stage.clientWidth * 1.12, stage.clientHeight * 1.18)
  scene.style.setProperty('--size', size + 'px')
  scene.style.setProperty('--image-h', picture.height * 100 + '%')
  scene.style.setProperty('--image-w', picture.width * 100 + '%')
  renderer.resize(size)
  renderer.paint(motion.uv)
}

function reset() {
  pointer = undefined
  pressedKey = ''
  motion.reset()
  stage.style.cursor = ''
  if (picture) renderer.paint(motion.uv)
}

function replace(next: Picture) {
  picture = next
  renderer.load(next)
  reset()
  layout()
  hint.classList.remove('dismiss')
  canvas.setAttribute('aria-label', (next.sample ? 'ねこもち' : '選んだ画像') + '。指で押すか引っぱって遊べます。キーボードではスペースキーと矢印キーで操作できます。')
}

let frame = 0
let last = 0
function tick(now: number) {
  frame = 0
  const dt = Math.min(.05, Math.max(.001, (now - last) / 1000))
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
  const a = Math.floor(x * 256), b = Math.floor(y * 256)
  // A narrow tolerance around visible pixels makes fine lines easier to grab.
  for (let j = b - 4; j <= b + 4; j++) {
    for (let i = a - 4; i <= a + 4; i++) {
      if (picture.alpha[(j * 256 + i) * 4 + 3] > 0) return true
    }
  }
  return false
}

function press(point: Point) {
  hint.classList.add('dismiss')
  motion.press(point)
  animate()
}

function release() {
  if (pointer !== undefined && stage.hasPointerCapture(pointer)) stage.releasePointerCapture(pointer)
  pointer = undefined
  pressedKey = ''
  motion.release()
  stage.style.cursor = ''
}

stage.addEventListener('pointerdown', e => {
  if (pointer !== undefined || pressedKey || e.button !== 0) return
  const point = position(e)
  if (!hits(point)) return
  e.preventDefault()
  stage.setPointerCapture(e.pointerId)
  pointer = e.pointerId
  stage.style.cursor = 'grabbing'
  press(point)
})
stage.addEventListener('pointermove', e => {
  const point = position(e)
  if (pointer === e.pointerId) motion.move(point)
  else if (pointer === undefined) stage.style.cursor = hits(point) ? 'grab' : ''
})
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  stage.addEventListener(event, e => { if (pointer === e.pointerId) release() })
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
  if (e.repeat || pressedKey || pointer !== undefined || !picture) return
  pressedKey = e.code
  press({ x: .5, y: .5 })
  const [dx, dy] = keys[e.code]
  motion.move({ x: .5 + dx, y: .5 + dy })
})
canvas.addEventListener('keyup', e => { if (pressedKey === e.code) release() })
canvas.addEventListener('blur', () => { if (pressedKey) release() })

const modes = document.querySelectorAll<HTMLButtonElement>('[data-mode]')
for (const button of modes) {
  button.addEventListener('click', () => {
    for (const other of modes) other.setAttribute('aria-pressed', String(other === button))
    motion.mode = button.dataset.mode as Mode
    if (!picture || pointer !== undefined || pressedKey) return
    // A short, distinct bounce previews the selected material.
    press({ x: .5, y: .45 })
    if (motion.mode === 'stretch') motion.move({ x: .72, y: .34 })
    motion.step(.05)
    motion.release()
  })
}

$('reset').onclick = () => { reset(); notify('元の形に戻しました') }
$('help').onclick = () => guide.showModal()
$('change').onclick = () => {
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

let request = 0
async function changeImage(selected?: File) {
  const token = ++request
  $('uploadStatus').textContent = '読み込み中…'
  try {
    const image = await loadPicture(selected)
    if (token !== request) return
    replace(image)
    images.close()
  } catch (error) {
    if (token !== request) return
    const message = error instanceof Error && !(error instanceof DOMException || error instanceof RangeError)
      ? error.message : '画像を読み込めませんでした。別のファイルで試してね。'
    if (images.open) $('uploadStatus').textContent = message
    else notify(message)
  }
}
images.addEventListener('close', () => request++)
$('choose').onclick = () => file.click()
$('sample').onclick = () => changeImage()
file.onchange = () => {
  if (file.files?.[0]) changeImage(file.files[0])
  file.value = ''
}
void changeImage()

function recordingUI(on: boolean) {
  for (const id of ['reset', 'record']) $(id).hidden = on
  for (const id of ['timer', 'stop', 'cancel']) $(id).hidden = !on
  for (const id of ['change', 'help']) $<HTMLButtonElement>(id).disabled = on
  if (on) hint.classList.add('dismiss')
}

function finish(discard = false) {
  if (!recording) return
  const clip = recording
  recording = undefined
  clearTimeout(limitTimer)
  release()
  recordingUI(false)
  if (discard) {
    clip.dispose()
    notify('録画を破棄しました')
  } else {
    preview(clip)
  }
}

$('record').onclick = () => {
  if (!picture || recording) return
  recording = new Recording(picture)
  recording.capture(renderer, motion.uv, performance.now())
  $('count').textContent = (duration / 1000).toFixed(1)
  recordingUI(true)
  limitTimer = window.setTimeout(() => finish(), duration)
  animate()
}
$('cancel').onclick = () => finish(true)
$('stop').onclick = () => finish()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { release(); finish() }
})
