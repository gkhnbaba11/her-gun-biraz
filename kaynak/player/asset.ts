import { gunzipSync } from 'fflate'

declare const SIZE: number
/** Reads the files described in docs/FORMAT.md. */

export type Sex = 'male' | 'female'
export type Vec3 = [number, number, number]

export interface Framing {
  center: Vec3
  from: Vec3
  height: number
  width: number
  radius?: number
}

export interface Header {
  layout: Record<string, [offset: number, bytes: number]>
  counts: number[]
  colors: number[]
}

export interface ClipHeader extends Header {
  rig: string
  rigHash: string
  fps: number
  steps: number[][]
  paths: Record<string, string>
  offsets?: string[]
  timings?: Record<string, string>
  overheadSwitch?: string
  prop?: string
  propJoints?: string[]
  stationary?: string
  /** Machines that stand still: name, position, and turn as a quaternion. */
  pieces?: [string, number, number, number, number, number, number, number][]
  /** Machine parts that move as they are. Their places are in the section `<path>Rigid`. */
  rigid?: string[]
  parts?: number[][]
  /** Height of a water surface. */
  water?: number
  shadows?: [number, number, number, number][]
  bounds?: [Vec3, Vec3]
  camera: Framing
  guides?: Record<string, Framing>
}

export interface RigHeader extends Header {
  joints: string[]
}

type Numbers = Float32Array | Uint16Array | Uint8Array
type Maker<T extends Numbers> = {
  new (buffer: ArrayBuffer, offset: number, length: number): T
  BYTES_PER_ELEMENT: number
}

export class Asset<H extends Header = Header> {
  constructor(
    readonly header: H,
    private readonly bytes: ArrayBuffer,
    private readonly start = 0,
  ) {}

  has(key: string) {
    return key in this.header.layout
  }

  array<T extends Numbers>(key: string, Type: Maker<T>): T {
    const span = this.header.layout[key]
    if (!span) throw new Error(`Missing section "${key}"`)
    const [offset, size] = span
    const from = this.start + offset
    if (offset < 0 || from + size > this.bytes.byteLength || size % Type.BYTES_PER_ELEMENT) {
      throw new Error(`Damaged section "${key}"`)
    }
    return new Type(this.bytes, from, size / Type.BYTES_PER_ELEMENT)
  }

  floats(key: string) {
    return this.array(key, Float32Array)
  }
}

/** A clip is one file: "TTF1", the payload offset, a JSON header, the payload. */
export function readClip(bytes: ArrayBuffer): Asset<ClipHeader> {
  const view = new DataView(bytes)
  if (bytes.byteLength < 16 || view.getUint32(0) !== 0x54544631) throw new Error('Not a TTF1 clip')
  const start = view.getUint32(4, true)
  if (start < 16 || start % 16 || start >= bytes.byteLength) throw new Error('Damaged TTF1 clip')
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, start - 8))) as ClipHeader
  return new Asset(header, bytes, start)
}

/** All movements lie in one gzipped file, moves.bin: the length of a JSON header, the header, the files. */
export class Library {
  private pack?: Promise<{ files: Record<string, [number, number]>; headers: Record<string, Header>; muscles: Record<string, number[]>; bytes: ArrayBuffer; start: number }>
  onProgress?: (part: number) => void

  constructor(readonly base: string) {}

  open() {
    this.pack ??= this.load()
    this.pack.catch(() => (this.pack = undefined))
    return this.pack
  }

  private async load() {
    const response = await fetch(this.base + '/moves.bin')
    if (!response.ok || !response.body) throw new Error(`${response.status} for moves.bin`)
    const total = Number(response.headers.get('content-length')) || SIZE
    const reader = response.body.getReader()
    const parts: Uint8Array[] = []
    let got = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      got += value.length
      this.onProgress?.(Math.min(1, got / total))
    }
    const zipped = new Uint8Array(got)
    let at = 0
    for (const part of parts) {
      zipped.set(part, at)
      at += part.length
    }
    // Some servers unpack the file on the way.
    const data = zipped[0] === 0x1f && zipped[1] === 0x8b ? gunzipSync(zipped) : zipped
    const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    const size = new DataView(bytes).getUint32(0, true)
    return { ...JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, size))), bytes, start: 4 + size }
  }

  private async file(path: string) {
    const { files, bytes, start } = await this.open()
    const [at, size] = files[path]
    return bytes.slice(start + at, start + at + size)
  }

  async clip(id: string, _sex: Sex, _signal?: AbortSignal) {
    return readClip(await this.file('clips/' + id))
  }

  async rig(name: string) {
    return new Asset((await this.open()).headers['rigs/' + name] as RigHeader, await this.file('rigs/' + name))
  }

  async equipment(name: string) {
    return new Asset((await this.open()).headers['equipment/' + name], await this.file('equipment/' + name))
  }

  skin(sex: Sex) {
    return `${this.base}/${sex}.jpg`
  }
}
