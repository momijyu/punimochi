import { surface, type Picture } from './image'
import { Renderer } from './renderer'
import { captureBackground, type Background } from './background'

export const duration = 5000
const gifInterval = 80
const videoTypes = [
  'video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'
]

function videoCapture() {
  if (!window.MediaRecorder?.isTypeSupported || !HTMLCanvasElement.prototype.captureStream) return
  const target = surface(720)
  let stream: MediaStream
  try {
    stream = target.canvas.captureStream(30)
  } catch {
    return
  }

  const close = () => stream.getTracks().forEach(track => track.stop())
  for (const mimeType of videoTypes) {
    if (!MediaRecorder.isTypeSupported(mimeType)) continue
    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
      const chunks: Blob[] = []
      const result = new Promise<Blob | null>(resolve => {
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
        recorder.onerror = () => { close(); resolve(null) }
        recorder.onstop = () => {
          close()
          const type = mimeType.split(';')[0]
          resolve(chunks.length ? new Blob(chunks, { type }) : null)
        }
      })
      recorder.start()
      return {
        target,
        stop() {
          if (recorder.state !== 'inactive') recorder.stop()
          return Promise.race([result, new Promise<null>(resolve => {
            const timer = setTimeout(() => { close(); resolve(null) }, 4000)
            result.then(() => clearTimeout(timer))
          })])
        }
      }
    } catch {
      // Some encoders report support but reject the stream at start.
    }
  }
  close()
}

export class Recording {
  private readonly background: HTMLCanvasElement
  private video = videoCapture()
  private start = performance.now()
  private lastVideo = -Infinity
  // Retain mesh snapshots instead of uncompressed images for the GIF fallback.
  private frames: { time: number; uv: Float32Array }[] = []
  private elapsed = 0
  private worker?: Worker

  constructor(private picture: Picture, private gloss: number, settings: Background) {
    this.background = captureBackground(settings, picture)
  }

  capture(renderer: Renderer, uv: Float32Array, now: number) {
    const time = this.elapsed = Math.max(0, Math.min(duration, now - this.start))
    if (this.video && time - this.lastVideo >= 30) {
      renderer.composite(this.video.target, this.background)
      this.lastVideo = time
    }
    if (time >= this.frames.length * gifInterval) this.frames.push({ time, uv: uv.slice() })
    return duration - time
  }

  async stop() {
    const result = this.video?.stop()
    this.video = undefined
    return result ? await result : null
  }

  dispose() {
    this.worker?.terminate()
    this.frames = []
    void this.stop()
  }

  gif(progress: (percent: number) => void): Promise<Blob> {
    const size = 384
    const output = surface(size, true)
    const replay = new Renderer(document.createElement('canvas'), this.frames[0].uv, true)
    replay.gloss = this.gloss
    replay.resize(size)
    replay.load(this.picture)
    const worker = this.worker = new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      let i = 0
      const fail = () => { worker.terminate(); reject(new Error('GIFを作成できませんでした。')) }
      function finish(blob: Blob) {
        worker.terminate()
        resolve(blob)
      }
      // Send one frame at a time to keep peak memory bounded on phones.
      const send = () => {
        try {
          const { time, uv } = this.frames[i]
          // GIF delays use hundredths of a second. Round timestamps before
          // subtraction to avoid accumulating rounding errors across the clip.
          const end = this.frames[i + 1]?.time ?? this.elapsed
          const delay = Math.max(30, (Math.round(end / 10) - Math.round(time / 10)) * 10)
          replay.paint(uv)
          replay.composite(output, this.background)
          const frame = output.getImageData(0, 0, size, size)
          worker.postMessage({ frame, delay, last: ++i === this.frames.length }, [frame.data.buffer])
          progress(Math.floor(i / this.frames.length * 100))
        } catch { fail() }
      }
      worker.onerror = fail
      worker.onmessage = ({ data }) => data ? finish(data) : send()
      send()
    })
  }
}
