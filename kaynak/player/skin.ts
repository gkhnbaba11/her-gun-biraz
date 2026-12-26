import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Asset, ClipHeader, RigHeader } from './asset'

/** Share of each form ("good" or a mistake) in the pose. They add up to 1. */
export type Weights = Record<string, number>

interface Joint {
  name: string
  /** Turning point for blends. Null for joints that blend as plain matrices. */
  pivot: Vector3 | null
  rest: Quaternion
  origin: Vector3
}

interface Path {
  samples: Float32Array
  keys: number
  bar: Float32Array | null
  parts: Float32Array | null
  rigid: Float32Array | null
}

const matrix = new Matrix4()
const qa = new Quaternion()
const qb = new Quaternion()
const va = new Vector3()
const vb = new Vector3()

function rotation(m: ArrayLike<number>, k: number, out: Quaternion) {
  matrix.set(m[k], m[k + 1], m[k + 2], 0, m[k + 4], m[k + 5], m[k + 6], 0, m[k + 8], m[k + 9], m[k + 10], 0, 0, 0, 0, 1)
  return out.setFromRotationMatrix(matrix).normalize()
}

function apply(m: ArrayLike<number>, k: number, p: Vector3, out: Vector3) {
  return out.set(
    m[k] * p.x + m[k + 1] * p.y + m[k + 2] * p.z + m[k + 3],
    m[k + 4] * p.x + m[k + 5] * p.y + m[k + 6] * p.z + m[k + 7],
    m[k + 8] * p.x + m[k + 9] * p.y + m[k + 10] * p.z + m[k + 11],
  )
}

/** Blend around the joint centre. A plain lerp of two rotations would shrink the limb. */
function blend(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number, t: number, pivot: Vector3, out: Float64Array, k: number) {
  if (t <= 0 || t >= 1) {
    const [from, at] = t <= 0 ? [a, i] : [b, j]
    for (let c = 0; c < 12; c++) out[k + c] = from[at + c]
    return
  }
  rotation(a, i, qa)
  rotation(b, j, qb)
  apply(a, i, pivot, va)
  apply(b, j, pivot, vb)
  qa.slerp(qb, t)
  va.lerp(vb, t).sub(vb.copy(pivot).applyQuaternion(qa))
  const e = matrix.makeRotationFromQuaternion(qa).elements
  for (let r = 0; r < 3; r++) {
    out[k + 4 * r] = e[r]
    out[k + 4 * r + 1] = e[4 + r]
    out[k + 4 * r + 2] = e[8 + r]
    out[k + 4 * r + 3] = va.getComponent(r)
  }
}

function makeJoint(name: string, rig: string, torso: boolean): Joint {
  const female = rig.endsWith('-female')
  const open = rig.includes('-palm-')
  const height = female ? 1.71 : 1.82
  const s = name.endsWith('L') ? -1 : 1
  const at = (x: number, y: number, z: number) => new Vector3(s * x, y, z).multiplyScalar(height)
  const joint: Joint = { name, pivot: null, rest: new Quaternion(), origin: new Vector3() }
  if (name.startsWith('upper')) joint.pivot = female ? at(0.081, 0.795, -0.039) : at(0.106, 0.782, -0.029)
  if (name.startsWith('fore')) joint.pivot = female ? at(0.132, 0.646, -0.035) : at(0.162, 0.641, -0.032)
  if (name.startsWith('grip')) {
    // Hands are sculpted in their own axes, so they turn about their own origin.
    const along = new Vector3(s * (open ? 0.38 : female ? 0.43 : 0.35), -1, open ? 0.12 : 0.1).normalize()
    const side = new Vector3().crossVectors(along, new Vector3(0, 0, open ? -1 : 1)).normalize()
    joint.rest.setFromRotationMatrix(new Matrix4().makeBasis(side, along, new Vector3().crossVectors(side, along)))
    joint.origin
      .copy(female ? at(0.184, 0.541, 0) : at(0.212, 0.52, -0.004))
      .add(new Vector3(0, 0.09, open ? 0 : 0.015).applyQuaternion(joint.rest))
    joint.pivot = new Vector3()
  }
  if (torso && (name === 'spine' || name === 'pelvis')) joint.origin.y = 0.6 * height
  return joint
}

/**
 * The body of one clip. `pose` moves the skin and the equipment to a frame.
 * It knows nothing about the scene, so it also runs in tests and workers.
 */
export class Skin {
  readonly frames: number
  /** Vertices of the seamless skin, three numbers each. */
  readonly points: Float32Array
  readonly normals: Float32Array
  /** For every drawn vertex, the vertex of the seamless skin below it. */
  readonly weld: Uint16Array
  /** Drawn triangles, with those of each muscle group together. */
  readonly indices: Uint16Array
  /** The same triangles on the seamless skin. */
  readonly triangles: Uint16Array
  /** Position of the bar, for clips with one bar. */
  readonly bar = new Vector3()
  /** Both ends of every moving part, six numbers each. */
  readonly ends: Float32Array
  /** Position and turn of every moving machine part, seven numbers each. */
  readonly places: Float32Array
  readonly propJoints: number[]

  private readonly depth: Float32Array
  private readonly timings = new Map<string, Float32Array>()
  private readonly paths = new Map<string, Path>()
  private readonly ramps = new Map<string, Float32Array>()
  private readonly joints: Joint[]
  private readonly now: Float64Array
  private readonly spans: Uint8Array
  private readonly bones: Uint8Array
  private bind: Float32Array
  private readonly arm: Uint8Array
  /** The body at rest, standing. */
  readonly rest: Float32Array
  /** The same without the loose clothes of `dress`. */
  readonly bare: Float32Array
  /** How much each point belongs to an arm or a hand, from 0 to 1. */
  readonly arms: Float32Array
  private readonly real: Float64Array
  private readonly dual: Float64Array

  constructor(
    readonly clip: Asset<ClipHeader>,
    rig: Asset<RigHeader>,
  ) {
    const h = clip.header
    const names = rig.header.joints
    const n = names.length
    this.joints = names.map((name) => makeJoint(name, h.rig, names.includes('spine')))
    this.propJoints = (h.propJoints ?? []).map((name) => {
      const index = names.indexOf(name)
      if (index < 0) throw new Error(`Unknown joint "${name}"`)
      this.joints[index].pivot ??= new Vector3()
      return index
    })
    this.now = new Float64Array(n * 12)
    this.real = new Float64Array(n * 4)
    this.dual = new Float64Array(n * 4)

    this.depth = clip.floats('depth')
    this.frames = this.depth.length
    for (const [mode, key] of Object.entries(h.timings ?? {})) this.timings.set(mode, clip.floats(key))
    const moving = (h.parts ?? []).filter((p) => p.length === 4).length
    this.ends = new Float32Array(moving * 6)
    this.places = new Float32Array((h.rigid ?? []).length * 7)
    for (const [mode, key] of Object.entries(h.paths)) {
      const samples = clip.floats(key)
      const keys = samples.length / (12 * n)
      if (!Number.isInteger(keys) || keys < 2) throw new Error(`Damaged path "${key}"`)
      this.paths.set(mode, {
        samples,
        keys,
        bar: h.prop && !h.propJoints ? clip.floats(key + 'Bar') : null,
        parts: moving ? clip.floats(key + 'Parts') : null,
        rigid: h.rigid ? clip.floats(key + 'Rigid') : null,
      })
    }
    for (const mode of h.offsets ?? []) {
      // From no offset, over the steps in between, to the whole offset.
      const middle = clip.has(mode + 'Ramp') ? clip.floats(mode + 'Ramp') : new Float32Array()
      const end = clip.floats(mode)
      const ramp = new Float32Array(end.length + middle.length + end.length)
      ramp.set(middle, end.length)
      ramp.set(end, end.length + middle.length)
      this.ramps.set(mode, ramp)
    }

    this.spans = rig.array('spans', Uint8Array)
    this.bones = rig.array('bones', Uint8Array)
    this.bind = rig.floats('bind')
    this.weld = rig.array('weld', Uint16Array)
    this.points = new Float32Array(this.spans.length * 3)
    this.normals = new Float32Array(this.spans.length * 3)
    this.arm = new Uint8Array(this.spans.length)
    this.rest = new Float32Array(this.spans.length * 3)
    for (let i = 0, c = 0; i < this.spans.length; i++) {
      va.set(0, 0, 0)
      for (let j = 0; j < this.spans[i]; j++, c++) {
        const joint = this.joints[this.bones[c]]
        const w = this.bind[4 * c + 3]
        va.add(vb.fromArray(this.bind, 4 * c).applyQuaternion(joint.rest)).addScaledVector(joint.origin, w)
        if (this.spans[i] > 1 && w > 0 && /^(upper|fore)/.test(joint.name)) this.arm[i] = 1
      }
      va.toArray(this.rest, 3 * i)
    }

    const source = rig.array('indices', Uint16Array)
    const faces = clip.array('faces', Uint16Array)
    const used = new Set(faces)
    const order: number[] = []
    for (let f = 0; f < source.length / 3; f++) if (!used.has(f)) order.push(f)
    order.push(...faces)
    this.indices = new Uint16Array(source.length)
    order.forEach((f, i) => this.indices.set(source.subarray(3 * f, 3 * f + 3), 3 * i))
    this.triangles = this.indices.map((i) => this.weld[i])
    this.bare = this.rest.slice()
    this.arms = new Float32Array(this.spans.length)
    for (let i = 0, c = 0; i < this.spans.length; i++) {
      for (let j = 0; j < this.spans[i]; j++, c++) if (/^(upper|fore|grip)/.test(this.joints[this.bones[c]].name)) this.arms[i] += this.bind[4 * c + 3]
    }
    if (h.rig.endsWith('-female')) this.dress(h.rig)
  }

  /**
   * Loose clothes: under the fabric the shape of the body is smoothed away, and the surface moves outward.
   * It changes the body at rest, so it bends along with every pose. The work is done once per rig.
   */
  private dress(name: string) {
    let done = dressed.get(name)
    if (!done) {
      const { rest, triangles, spans, bones, joints } = this
      const count = spans.length
      const tall = 1.71
      const cloth = new Float32Array(count)
      const torso = new Float32Array(count)
      for (let i = 0, c = 0; i < count; i++) {
        let hand = 0, arm = 0
        for (let j = 0; j < spans[i]; j++, c++) {
          const joint = joints[bones[c]].name
          const w = this.bind[4 * c + 3]
          if (joint.startsWith('grip')) hand += w
          if (/^(upper|fore)/.test(joint)) arm += w
        }
        const y = rest[3 * i + 1] / tall
        cloth[i] = (hand + arm > 0.5 ? step(y, 0.692, 0.7) : step(y, 0.058, 0.066)) * (1 - step(y, 0.838, 0.846))
        torso[i] = step(y, 0.4, 0.5) * (1 - step(y, 0.78, 0.84)) * (1 - Math.min(1, arm * 1.5))
      }
      const now = rest.slice()
      const sum = new Float32Array(count * 3)
      const share = new Float32Array(count)
      const spread = () => {
        sum.fill(0)
        share.fill(0)
        for (let t = 0; t < triangles.length; t += 3) {
          const a = triangles[t], b = triangles[t + 1], d = triangles[t + 2]
          for (let k = 0; k < 3; k++) {
            const all = now[3 * a + k] + now[3 * b + k] + now[3 * d + k]
            sum[3 * a + k] += all
            sum[3 * b + k] += all
            sum[3 * d + k] += all
          }
          share[a] += 3
          share[b] += 3
          share[d] += 3
        }
      }
      const smooth = (passes: number, where: Float32Array) => { for (let pass = 0; pass < passes; pass++) {
        spread()
        for (let i = 0; i < count; i++) {
          const much = where[i]
          if (much) for (let k = 0; k < 3; k++) now[3 * i + k] += much * (sum[3 * i + k] / share[i] - now[3 * i + k])
        }
      } }
      smooth(60, cloth)
      // The shirt is a smooth tube: its radius around the spine, blurred over height and angle, hides every detail below.
      const [rows, turns, from, to] = [80, 72, 0.44, 0.86]
      const radius = new Float32Array(rows * turns)
      const heavy = new Float32Array(rows * turns)
      const middle = (y: number) => -0.012 * tall * step(y, 0.5, 0.7)
      const place = (i: number) => {
        const y = now[3 * i + 1] / tall
        const x = now[3 * i], z = now[3 * i + 2] - middle(y)
        return { y, r: Math.hypot(x, z), row: ((y - from) / (to - from)) * (rows - 1), turn: ((Math.atan2(x, z) / (2 * Math.PI) + 1) % 1) * turns }
      }
      for (let i = 0; i < count; i++) {
        const { r, row, turn } = place(i)
        if (this.arms[i] > 0.35 || row < 0 || row > rows - 1) continue
        const at = Math.round(row) * turns + (Math.round(turn) % turns)
        radius[at] += r
        heavy[at]++
      }
      for (let k = 0; k < radius.length; k++) if (heavy[k]) { radius[k] /= heavy[k]; heavy[k] = 1 }
      const blur = (reach: number, wide: number, next: (row: number, turn: number, d: number) => number) => {
        const a = new Float32Array(radius.length), b = new Float32Array(radius.length)
        for (let row = 0; row < rows; row++) for (let turn = 0; turn < turns; turn++) for (let d = -reach; d <= reach; d++) {
          const k = next(row, turn, d)
          if (k < 0) continue
          const g = Math.exp(-(d * d) / (2 * wide * wide))
          a[row * turns + turn] += g * heavy[k] * radius[k]
          b[row * turns + turn] += g * heavy[k]
        }
        for (let k = 0; k < a.length; k++) { radius[k] = b[k] ? a[k] / b[k] : 0; heavy[k] = b[k] ? 1 : 0 }
      }
      for (let pass = 0; pass < 2; pass++) {
        blur(16, 5, (row, turn, d) => row * turns + ((turn + d + turns) % turns))
        blur(18, 6, (row, turn, d) => (row + d < 0 || row + d >= rows ? -1 : (row + d) * turns + turn))
      }
      const wrap = () => { for (let i = 0; i < count; i++) {
        const { y, row, turn } = place(i)
        const much = step(y, 0.482, 0.496) * (1 - step(y, 0.765, 0.815)) * (1 - step(this.arms[i], 0.02, 0.4))
        if (!much) continue
        const r0 = Math.floor(row), t0 = Math.floor(turn) % turns, t1 = (t0 + 1) % turns, u = row - r0, v = turn - Math.floor(turn)
        const r = (1 - u) * ((1 - v) * radius[r0 * turns + t0] + v * radius[r0 * turns + t1]) + u * ((1 - v) * radius[(r0 + 1) * turns + t0] + v * radius[(r0 + 1) * turns + t1])
        const angle = (turn / turns) * 2 * Math.PI
        now[3 * i] += much * (r * Math.sin(angle) - now[3 * i])
        now[3 * i + 2] += much * (r * Math.cos(angle) + middle(y) - now[3 * i + 2])
      } }
      // Straighten the triangles that were folded into the grooves of the body.
      for (let round = 0; round < 6; round++) {
        wrap()
        smooth(12, torso)
      }
      wrap()
      // Outward, along the smooth surface.
      const out = new Float32Array(count * 3)
      for (let t = 0; t < triangles.length; t += 3) {
        const a = 3 * triangles[t], b = 3 * triangles[t + 1], d = 3 * triangles[t + 2]
        const ux = now[b] - now[a], uy = now[b + 1] - now[a + 1], uz = now[b + 2] - now[a + 2]
        const vx = now[d] - now[a], vy = now[d + 1] - now[a + 1], vz = now[d + 2] - now[a + 2]
        const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
        for (const q of [a, b, d]) for (let k = 0; k < 3; k++) out[q + k] += n[k]
      }
      const bind = this.bind.slice()
      for (let i = 0, c = 0; i < count; i++) {
        const length = Math.hypot(out[3 * i], out[3 * i + 1], out[3 * i + 2]) || 1
        const y = rest[3 * i + 1] / tall
        const waist = step(y, 0.52, 0.6) * (1 - step(y, 0.64, 0.72))
        const loose = 0.013 + (0.012 + 0.016 * waist) * torso[i] + 0.012 * (1 - step(y, 0.1, 0.3))
        const move = [0, 1, 2].map((k) => cloth[i] * (now[3 * i + k] + (loose * out[3 * i + k]) / length - rest[3 * i + k]))
        for (let k = 0; k < 3; k++) now[3 * i + k] = rest[3 * i + k] + move[k]
        for (let j = 0; j < spans[i]; j++, c++) for (let k = 0; k < 3; k++) bind[4 * c + k] += bind[4 * c + 3] * move[k]
      }
      done = { bind, rest: now }
      dressed.set(name, done)
    }
    this.bind = done.bind
    this.rest.set(done.rest)
  }

  /** Forms this clip can show besides "good". */
  get modes() {
    const { paths, offsets, timings } = this.clip.header
    return [...new Set([...Object.keys(paths), ...(offsets ?? []), ...Object.keys(timings ?? {})])].filter((m) => m !== 'good')
  }

  /** A "tempo" mistake without its own timing is the good form at double speed. */
  get rushes() {
    return this.paths.has('tempo') && !this.timings.has('tempo')
  }

  pose(frame: number, weights: Weights = { good: 1 }) {
    const { joints, now, ends, places } = this
    const n = joints.length
    now.fill(0)
    ends.fill(0)
    places.fill(0)
    this.bar.set(0, 0, 0)
    let total = 0
    for (const [mode, weight] of Object.entries(weights)) {
      if (!(weight > 0)) continue
      const path = this.paths.get(mode) ?? this.paths.get('good')!
      const x = this.depthAt(mode, frame, weights) * (path.keys - 1)
      const key = Math.min(Math.floor(x), path.keys - 2)
      const t = x - key
      for (let i = 0; i < n; i++) {
        const a = 12 * (n * key + i)
        const b = a + 12 * n
        const k = 12 * i
        const pivot = joints[i].pivot
        if (pivot && total === 0) {
          blend(path.samples, a, path.samples, b, t, pivot, now, k)
        } else if (pivot) {
          blend(path.samples, a, path.samples, b, t, pivot, scratch, 0)
          blend(now, k, scratch, 0, weight / (total + weight), pivot, now, k)
        } else {
          for (let c = 0; c < 12; c++) {
            now[k + c] += weight * (path.samples[a + c] + t * (path.samples[b + c] - path.samples[a + c]))
          }
        }
      }
      total += weight
      if (path.bar) {
        va.fromArray(path.bar, 3 * key).lerp(vb.fromArray(path.bar, 3 * key + 3), t)
        this.bar.addScaledVector(va, weight)
      }
      if (path.parts) {
        const start = ends.length * key
        for (let c = 0; c < ends.length; c++) {
          const a = path.parts[start + c]
          ends[c] += weight * (a + t * (path.parts[start + ends.length + c] - a))
        }
      }
      if (path.rigid) {
        const start = places.length * key
        for (let c = 0; c < places.length; c++) {
          const a = path.rigid[start + c]
          places[c] += weight * (a + t * (path.rigid[start + places.length + c] - a))
        }
      }
      const ramp = this.ramps.get(mode)
      if (ramp) {
        const size = 12 * n
        const progress = weight * (ramp.length / size - 1)
        const step = Math.min(Math.floor(progress), ramp.length / size - 2)
        for (let c = 0; c < size; c++) {
          const a = ramp[step * size + c]
          now[c] += a + (progress - step) * (ramp[(step + 1) * size + c] - a)
        }
      }
    }
    this.breathe()
    this.bend()
    this.shade()
  }

  /** From -1 to 1: lifts the chest a little, so that a still pose does not look frozen. */
  breath = 0

  private breathe() {
    const i = this.joints.findIndex((j) => j.name === 'chest')
    if (i < 0 || !this.breath) return
    const k = 12 * i
    const deep = 1 + 0.02 * this.breath
    // About a point in the middle of the chest.
    for (let r = 0; r < 12; r += 4) {
      const z = this.now[k + r + 2]
      this.now[k + r + 2] = z * deep
    }
  }

  /** Where a hand holds its dumbbell. */
  hold(joint: number, position: Vector3, turn: Quaternion) {
    const k = 12 * joint
    position.set(this.now[k + 3], this.now[k + 7], this.now[k + 11])
    rotation(this.now, k, turn)
  }

  private depthAt(mode: string, frame: number, weights: Weights) {
    const line = this.timings.get(mode) ?? this.depth
    // Between two frames, so that motion stays smooth at any speed. The line starts over at the end.
    const i = Math.floor(frame) % line.length
    let next = line[(i + 1) % line.length]
    if (line[i] - next > 0.5) next = 1
    const value = line[i] + (frame - Math.floor(frame)) * (next - line[i])
    // Lift the bar clear of the head before it changes sides.
    const amount = weights[this.clip.header.overheadSwitch ?? ''] ?? 0
    if (amount <= 0 || amount >= 1) return value
    const t = Math.min(1, Math.min(amount, 1 - amount) / 0.29)
    return value * (1 - t * t * (3 - 2 * t))
  }

  private bend() {
    const { joints, now, real, dual, spans, bones, bind, arm, rest, points } = this
    for (let i = 0; i < joints.length; i++) {
      const k = 12 * i
      rotation(now, k, qa).multiply(qb.copy(joints[i].rest).conjugate())
      va.set(now[k + 3], now[k + 7], now[k + 11]).sub(vb.copy(joints[i].origin).applyQuaternion(qa))
      qa.toArray(real, 4 * i)
      qb.set(va.x / 2, va.y / 2, va.z / 2, 0).multiply(qa).toArray(dual, 4 * i)
    }
    for (let i = 0, c = 0; i < spans.length; i++) {
      const end = c + spans[i]
      let x = 0
      let y = 0
      let z = 0
      if (arm[i]) {
        // Dual quaternions keep the shoulder and elbow round.
        let rx = 0, ry = 0, rz = 0, rw = 0, dx = 0, dy = 0, dz = 0, dw = 0
        for (; c < end; c++) {
          const b = 4 * bones[c]
          let w = bind[4 * c + 3]
          if (rx * real[b] + ry * real[b + 1] + rz * real[b + 2] + rw * real[b + 3] < 0) w = -w
          rx += w * real[b]
          ry += w * real[b + 1]
          rz += w * real[b + 2]
          rw += w * real[b + 3]
          dx += w * dual[b]
          dy += w * dual[b + 1]
          dz += w * dual[b + 2]
          dw += w * dual[b + 3]
        }
        const length = Math.sqrt(rx * rx + ry * ry + rz * rz + rw * rw) || 1
        qa.set(rx / length, ry / length, rz / length, rw / length)
        va.fromArray(rest, 3 * i).applyQuaternion(qa)
        qb.set(dx / length, dy / length, dz / length, dw / length).multiply(qa.conjugate())
        x = va.x + 2 * qb.x
        y = va.y + 2 * qb.y
        z = va.z + 2 * qb.z
      } else {
        for (; c < end; c++) {
          const k = 12 * bones[c]
          const bx = bind[4 * c]
          const by = bind[4 * c + 1]
          const bz = bind[4 * c + 2]
          const w = bind[4 * c + 3]
          x += now[k] * bx + now[k + 1] * by + now[k + 2] * bz + now[k + 3] * w
          y += now[k + 4] * bx + now[k + 5] * by + now[k + 6] * bz + now[k + 7] * w
          z += now[k + 8] * bx + now[k + 9] * by + now[k + 10] * bz + now[k + 11] * w
        }
      }
      points[3 * i] = x
      points[3 * i + 1] = y
      points[3 * i + 2] = z
    }
  }

  private shade() {
    const { points: p, normals: n, triangles } = this
    n.fill(0)
    // No arrays or objects in this loop: it runs 43,000 times per picture.
    for (let i = 0; i < triangles.length; i += 3) {
      const a = 3 * triangles[i]
      const b = 3 * triangles[i + 1]
      const c = 3 * triangles[i + 2]
      const ax = p[a], ay = p[a + 1], az = p[a + 2]
      const ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az
      const vx = p[c] - ax, vy = p[c + 1] - ay, vz = p[c + 2] - az
      const x = uy * vz - uz * vy
      const y = uz * vx - ux * vz
      const z = ux * vy - uy * vx
      n[a] += x
      n[a + 1] += y
      n[a + 2] += z
      n[b] += x
      n[b + 1] += y
      n[b + 2] += z
      n[c] += x
      n[c + 1] += y
      n[c + 2] += z
    }
    for (let i = 0; i < n.length; i += 3) {
      const length = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1
      n[i] /= length
      n[i + 1] /= length
      n[i + 2] /= length
    }
  }
}

const scratch = new Float64Array(12)
const dressed = new Map<string, { bind: Float32Array; rest: Float32Array }>()

function step(x: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
