// The hit mask covers the same square as the image and the deformation mesh.
export const maskSize = 256
export const lightSize = maskSize * 2

// Blur the silhouette once when loading the picture. Three box filters give
// a soft, rounded edge. Transpose each pass to reuse it in both directions.
function blur(src: Float32Array, dst: Float32Array, radius: number) {
  const n = lightSize
  for (let y = 0; y < n; y++) {
    const start = y * n
    let sum = 0
    for (let x = -radius; x < n; x++) {
      if (x + radius < n) sum += src[start + x + radius]
      if (x > radius) sum -= src[start + x - radius - 1]
      if (x >= 0) dst[x * n + y] = sum / (2 * radius + 1)
    }
  }
}

function smooth(min: number, max: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - min) / (max - min)))
  return t * t * (3 - 2 * t)
}

// A soft-edged oval with its long axis pointing up and to the right.
function spot(x: number, y: number, width: number, height: number) {
  const u = (x * .76 - y * .65) / width
  const v = (x * .65 + y * .76) / height
  return 1 - smooth(.48, 1.48, u * u + v * v)
}

// Pack four independent lighting weights into one texture. The two glints
// can slide across the surface while the rim and shade stay on the contour.
export function lightMap(alpha: Uint8ClampedArray) {
  const n = lightSize
  const mask = new Float32Array(n * n)
  const temp = new Float32Array(n * n)
  const map = new Uint8ClampedArray(n * n * 4)
  let peak = 0
  for (let i = 3; i < alpha.length; i += 4) peak = Math.max(peak, alpha[i])
  if (!peak) return map
  const opacityAt = (x: number, y: number) => alpha[((y >> 1) * maskSize + (x >> 1)) * 4 + 3] / peak
  let left = n, right = 0, top = n, bottom = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const opacity = opacityAt(x, y)
      mask[y * n + x] = opacity
      if (opacity < .15) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  const width = right - left + 1, height = bottom - top + 1
  const size = Math.min(width, height)
  const radius = Math.max(1, Math.round(size * .065))
  // A broad blur can bridge a narrow notch, leaving a bright line across
  // the base of a protrusion. Check for open space just beyond the rim
  // using a narrower horizontal footprint than the rounded shading below.
  const occlusion = new Float32Array(n * n)
  blur(mask, temp, Math.max(1, Math.round(radius * .46)))
  blur(temp, occlusion, Math.round(radius * 1.3))
  for (let i = 0; i < 3; i++) {
    blur(mask, temp, radius)
    blur(temp, mask, radius)
  }

  // Prefer the upper left, but move onto a solid part of cutouts with
  // transparent padding, holes or irregular outlines.
  const aimX = left + .29 * width, aimY = top + .31 * height
  let cx = aimX, cy = aimY, best = Infinity
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const i = y * n + x
      const coverage = mask[i]
      const score = ((x - aimX) / size) ** 2 + ((y - aimY) / size) ** 2 + (1 - coverage) * .32
      if (score < best && opacityAt(x, y) >= .5) { best = score; cx = x; cy = y }

      // The direction of the silhouette's slope separates the reflected sky
      // on the right from the cooler shadow underneath. Leave outlines clear.
      const side = Math.max(0, mask[i - radius] - mask[i + radius])
      const slope = mask[i - radius * n] - mask[i + radius * n]
      const edge = smooth(.54, .77, coverage)
      // Half coverage is roughly the contour. Probe farther from pixels
      // deeper inside, interpolating so the fade doesn't form steps.
      const offset = radius * (.44 + 3 * Math.max(0, coverage - .5))
      const j = i + Math.floor(offset)
      const blocked = occlusion[j] + (occlusion[j + 1] - occlusion[j]) * (offset % 1)
      // Slanted edges naturally fill part of the probe even in open space.
      const exposed = 1 - smooth(.02, .34, blocked - Math.abs(slope) * .65)
      const rim = side * edge * exposed * (1 - smooth(.76, .94, coverage))
        * (1 - smooth(.57, .91, (y - top) / height))
      const shade = Math.max(0, slope) * smooth(.47, .69, coverage) * .43 + side * edge * .16
      map[i * 4 + 2] = 255 * rim * 1.5
      map[i * 4 + 3] = 255 * shade
    }
  }

  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const u = (x - cx) / size, v = (y - cy) / size
      const i = (y * n + x) * 4
      const halo = .23 * (1 - smooth(0, .036, u * u + v * v))
      const main = spot(u, v, .09, .044)
      const dot = spot(u + .073, v - .105, .028, .022)
      map[i] = 255 * Math.min(1, halo + main + dot * .9)
      map[i + 1] = 255 * spot(u + .14, v - .27, .036, .012)
    }
  }
  return map
}
