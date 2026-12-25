export const cells = 64
export const stride = (cells + 1) * 2
export const rest = new Float32Array((cells + 1) * stride)
for (let y = 0; y <= cells; y++) {
  for (let x = 0; x <= cells; x++) {
    rest[y * stride + x * 2] = x / cells
    rest[y * stride + x * 2 + 1] = y / cells
  }
}

const presets = {
  mochi:   { radius: .23, reach: .26, dent: .64, frequency: 16, drag: 14, coupling: 1700 },
  jelly:   { radius: .19, reach: .22, dent: .54, frequency: 27, drag: 6,  coupling: 2400 },
  stretch: { radius: .20, reach: .41, dent: .38, frequency: 21, drag: 9,  coupling: 1200 },
}
export type Mode = keyof typeof presets
export type Point = { x: number; y: number }

// Each point on the display mesh tracks a coordinate in the image. Moving
// those coordinates in reverse keeps the rendered surface free of holes.
export class Motion {
  mode: Mode = 'mochi'
  readonly uv = rest.slice()
  private readonly goal = rest.slice()
  private readonly velocity = new Float32Array(rest.length)
  private grabbed = false
  private anchor: Point = { x: .5, y: .5 }
  active = false

  reset() {
    this.grabbed = this.active = false
    this.uv.set(rest)
    this.goal.set(rest)
    this.velocity.fill(0)
  }

  source({ x, y }: Point) {
    const column = Math.round(x * cells)
    const row = Math.round(y * cells)
    const i = row * stride + column * 2
    return { x: this.uv[i], y: this.uv[i + 1] }
  }

  press(point: Point) {
    this.anchor = this.source(point)
    this.grabbed = this.active = true
    this.move(point)
    // Give even a tap between two frames a visible impulse.
    for (let i = 0; i < rest.length; i++) {
      this.velocity[i] += (this.goal[i] - this.uv[i]) * 11
    }
  }

  move(point: Point) {
    if (!this.grabbed) return
    const { radius, reach, dent } = presets[this.mode]
    const { x: ax, y: ay } = this.anchor
    const dx = point.x - ax, dy = point.y - ay
    const length = Math.hypot(dx, dy)
    const limit = length ? reach * Math.tanh(length / reach) / length : 1
    const pullX = dx * limit, pullY = dy * limit
    const pinch = dent / (1 + length * 9)
    const r2 = radius ** 2
    for (let i = 0; i < rest.length; i += 2) {
      const x = rest[i], y = rest[i + 1]
      let u = x, v = y
      // Compose small pulls along the drag path to avoid folding long stretches.
      for (let j = 4; j > 0; j--) {
        const rx = u - ax - pullX * (j / 4)
        const ry = v - ay - pullY * (j / 4)
        const influence = .25 * Math.exp(-(rx * rx + ry * ry) / (2 * r2))
        u -= influence * pullX
        v -= influence * pullY
      }
      const rx = u - ax, ry = v - ay
      const pressure = pinch * Math.exp(-(rx * rx + ry * ry) / r2)
      u += pressure * rx * .65 - (x - .5) * pinch * .06
      v += pressure * (ry - .057) + (y - .55) * pinch * .12
      // Keep the outer rows still, even when the pointer leaves the viewport.
      const edge = Math.max(0, Math.min(1, (Math.min(x, y, 1 - x, 1 - y) - .082) / .13))
      const fade = edge * edge * (3 - 2 * edge)
      this.goal[i] = x + (u - x) * fade
      this.goal[i + 1] = y + (v - y) * fade
    }
  }

  release() {
    this.grabbed = false
    this.goal.set(rest)
  }

  step(seconds: number) {
    if (!this.active) return
    const { frequency, drag, coupling } = presets[this.mode]
    const stiffness = this.grabbed ? 1500 : frequency ** 2
    const damping = this.grabbed ? 56 : drag
    // Subdivide slow frames to keep spring integration stable.
    const steps = Math.max(1, Math.ceil(seconds * 120))
    const dt = seconds / steps
    const { uv, goal, velocity } = this
    let energy = 0
    for (let n = 0; n < steps; n++) {
      energy = 0
      for (let i = stride; i < uv.length - stride; i++) {
        const at = uv[i]
        const neighbors = uv[i - stride] + uv[i + stride] + uv[i - 2] + uv[i + 2] - 4 * at
        velocity[i] += ((goal[i] - at) * stiffness + neighbors * coupling - velocity[i] * damping) * dt
      }
      for (let i = stride; i < uv.length - stride; i++) {
        if (i % stride < 2 || i % stride >= stride - 2) { velocity[i] = 0; continue }
        uv[i] += velocity[i] * dt
        energy = Math.max(energy, Math.abs(velocity[i]) + Math.abs(uv[i] - rest[i]) * 20)
      }
    }
    if (!this.grabbed && energy < .003) this.reset()
  }
}
