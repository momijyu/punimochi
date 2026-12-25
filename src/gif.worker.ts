import { GIFEncoder, applyPalette, quantize } from 'gifenc'

// The first frame contains the entire illustration, so reuse its palette to
// prevent flicker and avoid quantizing the full image on every frame.
const encoder = GIFEncoder()
let palette: number[][] | undefined

self.onmessage = (event: MessageEvent<{ frame: ImageData; delay: number; last: boolean }>) => {
  const { frame, delay, last } = event.data
  const first = !palette
  palette ??= quantize(frame.data, 256)
  encoder.writeFrame(applyPalette(frame.data, palette), frame.width, frame.height,
    { palette: first ? palette : undefined, delay })
  if (last) {
    encoder.finish()
    self.postMessage(new Blob([encoder.bytes()], { type: 'image/gif' }))
  } else {
    self.postMessage(null)
  }
}
