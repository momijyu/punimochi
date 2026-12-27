import { surface, type Picture } from './image'
import { Renderer } from './renderer'
import { captureBackground, type Background } from './background'

export const duration = 5000
const gifInterval = 80

type VideoCapture = {
  target: CanvasRenderingContext2D
  output?: MediaStreamAudioDestinationNode
  stop(): Promise<Blob | null>
}

function videoCapture(audio?: AudioContext): VideoCapture | undefined {
  if (!window.MediaRecorder?.isTypeSupported || !HTMLCanvasElement.prototype.captureStream) return
  const target = surface(720)
  let stream: MediaStream
  try {
    stream = target.canvas.captureStream(30)
  } catch {
    return
  }

  // Only the toy's synthesized sounds reach this track. No microphone input.
  let output: MediaStreamAudioDestinationNode | undefined
  let silence: ConstantSourceNode | undefined
  if (audio) {
    try {
      output = audio.createMediaStreamDestination()
      // Keep the audio clock running between taps. A disconnected destination
      // can collapse silent gaps and even shorten the video in WebKit.
      const source = audio.createConstantSource()
      source.offset.value = 0
      source.connect(output)
      source.start()
      silence = source
      stream.addTrack(output.stream.getAudioTracks()[0])
    } catch {
      silence?.stop()
      output?.stream.getTracks().forEach(track => track.stop())
      silence = undefined
      output = undefined
    }
  }
  const close = () => {
    silence?.stop()
    silence?.disconnect()
    silence = undefined
    stream.getTracks().forEach(track => track.stop())
  }
  const opus = output ? ',opus' : ''
  const videoTypes = [
    'video/mp4;codecs=avc1.42E01E' + (output ? ',mp4a.40.2' : ''), 'video/mp4',
    'video/webm;codecs=vp9' + opus, 'video/webm;codecs=vp8' + opus, 'video/webm',
  ]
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
        target, output,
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
  if (output) return videoCapture()
}

export class Recording {
  private readonly background: HTMLCanvasElement
  private video?: VideoCapture
  readonly hasSound: boolean
  get soundOutput() { return this.video?.output }
  private readonly start: number
  private lastVideo = -Infinity
  // Retain mesh snapshots instead of uncompressed images for the GIF fallback.
  private frames: { time: number; uv: Float32Array }[] = []
  private elapsed = 0
  private abortGif?: () => void

  constructor(private picture: Picture, private gloss: number, settings: Background, audio?: AudioContext) {
    this.background = captureBackground(settings, picture)
    this.video = videoCapture(audio)
    this.hasSound = !!this.soundOutput
    this.start = performance.now()
  }

  capture(renderer: Renderer, uv: Float32Array, now: number) {
    const time = this.elapsed = Math.max(this.elapsed, Math.min(duration, now - this.start))
    if (this.video && time - this.lastVideo >= 30) {
      renderer.composite(this.video.target, this.background)
      this.lastVideo = time
    }
    // Never catch up missed frames in a burst after a slow render.
    const last = this.frames.at(-1)
    if (!last || time - last.time >= gifInterval) {
      this.frames.push({ time: last ? time : 0, uv: uv.slice() })
    }
    return duration - time
  }

  async stop() {
    // The stop timer can fire between two paints. Hold the last frame up
    // to the actual stop time and merge a too-short tail with its predecessor.
    this.elapsed = Math.max(this.elapsed, Math.min(duration, performance.now() - this.start))
    if (this.frames.length > 1 && this.elapsed - this.frames.at(-1)!.time < 30) this.frames.pop()
    const result = this.video?.stop()
    this.video = undefined
    return result ? await result : null
  }

  dispose() {
    this.cancelGif()
    this.frames = []
    if (this.video) void this.stop()
  }

  cancelGif() {
    this.abortGif?.()
  }

  gif(progress: (percent: number) => void): Promise<Blob> {
    const size = 384
    const output = surface(size, true)
    const replay = new Renderer(document.createElement('canvas'), this.frames[0].uv, true)
    replay.gloss = this.gloss
    replay.resize(size)
    replay.load(this.picture)
    const worker = new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      let i = 0
      let timer: number
      const cleanup = () => {
        clearTimeout(timer)
        worker.onmessage = worker.onerror = null
        worker.removeEventListener('messageerror', fail)
        worker.terminate()
        this.abortGif = undefined
      }
      const fail = () => { cleanup(); reject(new Error('GIFを作成できませんでした。')) }
      this.abortGif = fail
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
          timer = window.setTimeout(fail, 10000)
          worker.postMessage({ frame, delay, last: ++i === this.frames.length }, [frame.data.buffer])
          progress(Math.floor(i / this.frames.length * 100))
        } catch { fail() }
      }
      worker.onerror = fail
      worker.addEventListener('messageerror', fail)
      worker.onmessage = ({ data }) => {
        clearTimeout(timer)
        if (!data) return send()
        cleanup()
        resolve(data)
      }
      send()
    })
  }
}
