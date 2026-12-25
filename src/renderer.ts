import { cells, rest, stride } from './motion'
import { surface, type Picture } from './image'

interface Painter {
  load(picture: Picture): void
  paint(uv: Float32Array): void
}

function webGL(gl: WebGLRenderingContext): Painter {
  const program = gl.createProgram()!
  function compile(type: number, source: string) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  compile(gl.VERTEX_SHADER, `
    attribute vec2 position;
    attribute vec2 coord;
    varying vec2 uv;
    void main() {
      gl_Position = vec4(position * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
      uv = coord;
    }
  `)
  compile(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec2 uv;
    uniform sampler2D image;
    void main() {
      gl_FragColor = texture2D(image, uv);
    }
  `)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('描画を開始できませんでした。')
  gl.useProgram(program)
  const indices: number[] = []
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const a = y * (cells + 1) + x, b = a + cells + 1
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)
  for (const attribute of ['position', 'coord']) {
    const location = gl.getAttribLocation(program, attribute)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, rest, attribute === 'position' ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW)
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0)
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  return {
    load({ pixels }) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    },
    paint(uv) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, uv)
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
    }
  }
}

// A small scanline renderer lets the same physics run without WebGL. Each
// block is interpolated from its four mesh corners. Copy RGBA as one word.
function software(ctx: CanvasRenderingContext2D): Painter {
  const size = 1024
  const input = surface(size, true)
  let source: Uint32Array
  let frame: ImageData
  return {
    load({ pixels }) {
      input.clearRect(0, 0, size, size)
      input.drawImage(pixels, 0, 0, size, size)
      source = new Uint32Array(input.getImageData(0, 0, size, size).data.buffer)
    },
    paint(uv) {
      const width = ctx.canvas.width
      if (uv.every((value, i) => value === rest[i])) {
        ctx.clearRect(0, 0, width, width)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(input.canvas, 0, 0, width, width)
        return
      }
      const block = width / cells
      if (frame?.width !== width) frame = ctx.createImageData(width, width)
      const output = new Uint32Array(frame.data.buffer)
      let k = 0
      for (let y = 0; y < width; y++) {
        const row = (y + .5) / block
        const t = row % 1
        const start = Math.floor(row) * stride
        for (let i = start; i < start + cells * 2; i += 2) {
          let u = (uv[i] * (1 - t) + uv[i + stride] * t) * size
          let v = (uv[i + 1] * (1 - t) + uv[i + stride + 1] * t) * size
          const du = ((uv[i + 2] * (1 - t) + uv[i + stride + 2] * t) * size - u) / block
          const dv = ((uv[i + 3] * (1 - t) + uv[i + stride + 3] * t) * size - v) / block
          u += du / 2
          v += dv / 2
          for (let j = 0; j < block; j++, u += du, v += dv) {
            output[k++] = source[(v | 0) * size + (u | 0)]
          }
        }
      }
      ctx.putImageData(frame, 0, 0)
    },
  }
}

export class Renderer {
  private painter: Painter
  private picture!: Picture
  private readonly gl: WebGLRenderingContext | null

  constructor(readonly canvas: HTMLCanvasElement, current: Float32Array, cpuOnly = false) {
    const gl = this.gl = cpuOnly ? null : canvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: true, depth: false })
    this.painter = gl ? webGL(gl) : software(canvas.getContext('2d', { willReadFrequently: true })!)
    if (gl) {
      canvas.addEventListener('webglcontextlost', event => event.preventDefault())
      canvas.addEventListener('webglcontextrestored', () => {
        this.painter = webGL(gl)
        this.load(this.picture)
        this.paint(current)
      })
    }
  }

  load(picture: Picture) {
    this.picture = picture
    this.painter.load(picture)
  }

  resize(cssSize: number) {
    const pixelRatio = Math.max(1.5, Math.min(2.5, devicePixelRatio))
    const size = Math.max(384, Math.min(this.gl ? 1344 : 768,
      Math.ceil(cssSize * pixelRatio / cells) * cells))
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size
  }

  paint(uv: Float32Array) {
    this.painter.paint(uv)
  }

  composite(ctx: CanvasRenderingContext2D) {
    const size = ctx.canvas.width
    ctx.fillStyle = '#ddd3ff'
    ctx.fillRect(0, 0, size, size)
    ctx.fillStyle = '#9061bd45'
    ctx.beginPath()
    ctx.ellipse(size / 2, (.495 + this.picture.height / 2) * size,
      this.picture.width * .49 * size, .035 * size, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.drawImage(this.canvas, 0, 0, size, size)
  }
}
