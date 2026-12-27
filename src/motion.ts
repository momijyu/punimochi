export const cells = 64
export const stride = (cells + 1) * 2
export const rest = new Float32Array((cells + 1) * stride)
for (let y = 0; y <= cells; y++) {
  for (let x = 0; x <= cells; x++) {
    rest[y * stride + x * 2] = x / cells
    rest[y * stride + x * 2 + 1] = y / cells
  }
}

const mochi = { radius: .23, reach: .26, dent: .64, frequency: 16, drag: 14, coupling: 1700 }
export type Point = { x: number; y: number }
type Grip = { anchor: Point; point: Point }

// Each point on the display mesh tracks a coordinate in the image. Moving
// those coordinates in reverse keeps the rendered surface free of holes.
export class Motion {
  wobble = 50
  readonly uv = rest.slice()
  private readonly goal = rest.slice()
  private readonly velocity = new Float32Array(rest.length)
  private readonly grips = new Map<number, Grip>()
  private dirty = false
  active = false

  get count() { return this.grips.size }
  get ids() { return this.grips.keys() }
  holds(id: number) { return this.grips.has(id) }

  pullDistance(id = -1) {
    const grip = this.grips.get(id)
    if (!grip) return 0
    return Math.hypot(grip.point.x - grip.anchor.x, grip.point.y - grip.anchor.y)
  }

  reset() {
    this.grips.clear()
    this.dirty = this.active = false
    this.uv.set(rest)
    this.goal.set(rest)
    this.velocity.fill(0)
  }

  source({ x, y }: Point) {
    // Interpolate across the same triangles as the WebGL renderer, including
    // between vertices where a second finger grabs an already stretched edge.
    const column = Math.min(cells - 1, Math.floor(x * cells))
    const row = Math.min(cells - 1, Math.floor(y * cells))
    const i = row * stride + column * 2
    const dx = x * cells - column, dy = y * cells - row
    const { uv } = this
    const blend = (k: number) => dx + dy <= 1
      ? uv[k] * (1 - dx - dy) + uv[k + 2] * dx + uv[k + stride] * dy
      : uv[k + stride + 2] * (dx + dy - 1) + uv[k + stride] * (1 - dx) + uv[k + 2] * (1 - dy)
    return { x: blend(i), y: blend(i + 1) }
  }

  press(point: Point, id = -1) {
    if (this.count >= 2 || this.holds(id)) return
    this.grips.set(id, { anchor: this.source(point), point })
    this.active = true
    this.updateGoal()
    // Give even a tap between two frames a visible impulse.
    for (let i = 0; i < rest.length; i++) {
      this.velocity[i] += (this.goal[i] - this.uv[i]) * 11
    }
  }

  move(point: Point, id = -1) {
    const grip = this.grips.get(id)
    if (!grip || (grip.point.x === point.x && grip.point.y === point.y)) return
    grip.point = point
    // Both fingers can send several moves in one display frame.
    this.dirty = true
  }

  private updateGoal() {
    this.dirty = false
    const { radius, reach, dent } = mochi
    const pulls = Array.from(this.grips.values(), ({ anchor, point }) => {
      const dx = point.x - anchor.x, dy = point.y - anchor.y
      const length = Math.hypot(dx, dy)
      const limit = length ? reach * Math.tanh(length / reach) / length : 1
      return { ...anchor, dx: dx * limit, dy: dy * limit, pinch: dent / (1 + length * 9) }
    })
    const r2 = (radius * (pulls.length === 2 ? .8 : 1)) ** 2
    const squeeze = pulls.reduce((sum, p) => sum + p.pinch, 0) / pulls.length
    for (let i = 0; i < rest.length; i += 2) {
      const x = rest[i], y = rest[i + 1]
      let u = x, v = y
      // Combine both pulls at the same coordinate before each small step.
      // Normalizing overlapping regions avoids doubling a shared motion.
      for (let j = 4; j > 0; j--) {
        let dx = 0, dy = 0, total = 0
        for (const p of pulls) {
          const rx = u - p.x - p.dx * (j / 4)
          const ry = v - p.y - p.dy * (j / 4)
          const weight = Math.exp(-(rx * rx + ry * ry) / (2 * r2))
          dx += weight * p.dx
          dy += weight * p.dy
          total += weight
        }
        const scale = .25 / Math.max(1, total)
        u -= scale * dx
        v -= scale * dy
      }
      let pressX = 0, pressY = 0, total = 0
      for (const p of pulls) {
        const rx = u - p.x, ry = v - p.y
        const weight = Math.exp(-(rx * rx + ry * ry) / r2)
        pressX += weight * p.pinch * rx * .65
        pressY += weight * p.pinch * (ry - .057)
        total += weight
      }
      u += pressX / Math.max(1, total) - (x - .5) * squeeze * .06
      v += pressY / Math.max(1, total) + (y - .55) * squeeze * .12
      // Keep the outer rows still, even when the pointer leaves the viewport.
      const edge = Math.max(0, Math.min(1, (Math.min(x, y, 1 - x, 1 - y) - .082) / .13))
      const fade = edge * edge * (3 - 2 * edge)
      this.goal[i] = x + (u - x) * fade
      this.goal[i + 1] = y + (v - y) * fade
    }
  }

  release(id?: number) {
    if (id !== undefined && !this.holds(id)) return
    // A quick flick may finish before requestAnimationFrame consumes its move.
    if (this.dirty) this.step(1 / 120)
    if (id === undefined) this.grips.clear()
    else this.grips.delete(id)
    this.dirty = this.count > 0
    if (!this.dirty) this.goal.set(rest)
  }

  step(seconds: number) {
    if (!this.active) return
    if (this.dirty) this.updateGoal()
    // Leave the drag response unchanged. At 50 the release matches the
    // original spring, at zero it is critically damped.
    const offset = (this.wobble - 50) / 50
    const frequency = mochi.frequency + 8 * Math.max(0, offset)
    const damping = this.count ? 56 : mochi.drag - offset * (offset < 0 ? 18 : 8.5)
    const stiffness = this.count ? 1500 : frequency ** 2
    const { coupling } = mochi
    // Catch up through 5 fps, bounding work after a long stall or tab switch.
    seconds = Math.min(seconds, .2)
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
    if (!this.count && energy < .003) this.reset()
  }
}
