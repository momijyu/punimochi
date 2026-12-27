import { cells, rest, stride } from './motion'
import { surface, type Picture } from './image'
import { lightSize } from './gloss'

interface Painter {
  load(picture: Picture): void
  paint(uv: Float32Array, gloss: number): void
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
    varying vec2 offset;
    void main() {
      gl_Position = vec4(position * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
      uv = coord;
      offset = position - coord;
    }
  `)
  compile(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec2 uv;
    varying vec2 offset;
    uniform sampler2D image;
    uniform sampler2D light;
    uniform float gloss;
    void main() {
      vec4 color = texture2D(image, uv);
      if (gloss > 0. && color.a > 0.) {
        vec2 glints = texture2D(light, uv + offset * .12).rg;
        vec2 edge = texture2D(light, uv).ba;
        float white = (glints.r + glints.g * min(1., length(offset) * 12.)) * gloss * (2. - gloss);
        float rim = edge.x * gloss * (1. - white);
        float shade = edge.y * gloss * (1. - white - rim);
        vec3 tint = vec3(white) + rim * vec3(.90, .95, 1.) + shade * vec3(.25, .29, .57);
        color.rgb = color.rgb * (1. - white - rim - shade) + tint * color.a;
      }
      gl_FragColor = color;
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
  const strength = gl.getUniformLocation(program, 'gloss')
  for (const [unit, name] of ['image', 'light'].entries()) {
    gl.uniform1i(gl.getUniformLocation(program, name), unit)
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  }
  return {
    load({ pixels, light }) {
      gl.activeTexture(gl.TEXTURE0)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      gl.activeTexture(gl.TEXTURE1)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lightSize, lightSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(light.buffer))
    },
    paint(uv, gloss) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.uniform1f(strength, gloss)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, uv)
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
    }
  }
}

// Match the shader for Canvas 2D and GIF replay. ImageData uses straight
// alpha, so only the three color channels need to be blended here.
function lightIndex(u: number, v: number) {
  return (Math.floor(v * lightSize) * lightSize + Math.floor(u * lightSize)) * 4
}

function reflect(data: Uint8ClampedArray, k: number, map: Uint8ClampedArray, gloss: number,
  u: number, v: number, dx: number, dy: number) {
  const a = lightIndex(u, v)
  const b = lightIndex(u + dx * .12, v + dy * .12)
  if (!(map[b] | map[b + 1] | map[a + 2] | map[a + 3])) return
  const glint = map[b + 1] ? map[b + 1] * Math.min(1, Math.sqrt(dx * dx + dy * dy) * 12) : 0
  const white = (map[b] + glint) * gloss * (2 - gloss) / 255
  const rim = map[a + 2] * gloss * (1 - white) / 255
  const shade = map[a + 3] * gloss * (1 - white - rim) / 255
  const base = 1 - white - rim - shade
  data[k]     = data[k]     * base + 255 * (white + .90 * rim + .25 * shade)
  data[k + 1] = data[k + 1] * base + 255 * (white + .95 * rim + .29 * shade)
  data[k + 2] = data[k + 2] * base + 255 * (white + rim + .57 * shade)
}

// A small scanline renderer lets the same physics run without WebGL. Each
// block is interpolated from its four mesh corners. Copy RGBA as one word.
function software(ctx: CanvasRenderingContext2D): Painter {
  const size = 1024
  const input = surface(size, true)
  let source: Uint32Array
  let light: Uint8ClampedArray
  let frame: ImageData
  return {
    load(picture) {
      light = picture.light
      input.clearRect(0, 0, size, size)
      input.drawImage(picture.pixels, 0, 0, size, size)
      source = new Uint32Array(input.getImageData(0, 0, size, size).data.buffer)
    },
    paint(uv, gloss) {
      const width = ctx.canvas.width
      const still = uv.every((value, i) => value === rest[i])
      if (still) {
        ctx.clearRect(0, 0, width, width)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(input.canvas, 0, 0, width, width)
        if (!gloss) return
        frame = ctx.getImageData(0, 0, width, width)
      }
      const block = width / cells
      if (frame?.width !== width) frame = ctx.createImageData(width, width)
      const output = new Uint32Array(frame.data.buffer)
      const data = frame.data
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
            if (!still) output[k] = source[(v | 0) * size + (u | 0)]
            if (gloss && data[k * 4 + 3]) {
              const dx = (k % width + .5) / width - u / size
              const dy = (y + .5) / width - v / size
              reflect(data, k * 4, light, gloss, u / size, v / size, dx, dy)
            }
            k++
          }
        }
      }
      ctx.putImageData(frame, 0, 0)
    },
  }
}

export class Renderer {
  gloss = 0
  private painter: Painter
  private picture!: Picture
  private readonly gl: WebGLRenderingContext | null

  constructor(readonly canvas: HTMLCanvasElement, current: Float32Array, cpuOnly = false) {
    const gl = cpuOnly ? null : canvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: true, depth: false })
    if (gl) {
      try {
        this.painter = webGL(gl)
        this.gl = gl
        canvas.addEventListener('webglcontextlost', event => event.preventDefault())
        canvas.addEventListener('webglcontextrestored', () => {
          this.painter = webGL(gl)
          if (this.picture) {
            this.load(this.picture)
            this.paint(current)
          }
        })
        return
      } catch {
        // A canvas that has acquired WebGL cannot switch to a 2D context.
        this.canvas = canvas.cloneNode(false) as HTMLCanvasElement
        canvas.replaceWith(this.canvas)
      }
    }
    this.gl = null
    this.painter = software(this.canvas.getContext('2d', { willReadFrequently: true })!)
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
    this.painter.paint(uv, this.gloss)
  }

  composite(ctx: CanvasRenderingContext2D, background: HTMLCanvasElement) {
    const size = ctx.canvas.width
    ctx.drawImage(background, 0, 0, size, size)
    ctx.drawImage(this.canvas, 0, 0, size, size)
  }
}
