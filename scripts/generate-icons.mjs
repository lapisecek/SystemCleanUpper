import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const buildDir = path.resolve(process.cwd(), 'build')
fs.mkdirSync(buildDir, { recursive: true })

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  crcTable[n] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function encodeRGBAtoPNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  const compressed = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4)
  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const idx = (y * size + x) * 4
    buf[idx] = r
    buf[idx + 1] = g
    buf[idx + 2] = b
    buf[idx + 3] = a
  }

  const fillRect = (x0, y0, x1, y1, r, g, b, a = 255) => {
    const sx = Math.max(0, Math.floor(x0))
    const sy = Math.max(0, Math.floor(y0))
    const ex = Math.min(size, Math.ceil(x1))
    const ey = Math.min(size, Math.ceil(y1))
    for (let y = sy; y < ey; y++) {
      for (let x = sx; x < ex; x++) {
        setPixel(x, y, r, g, b, a)
      }
    }
  }

  // Ground: Obsidian #0a0a09
  fillRect(0, 0, size, size, 10, 10, 9, 255)

  // Hairline perimeter frame #2e2e2b
  const border = Math.max(1, Math.round(size * 0.035))
  fillRect(0, 0, size, border, 46, 46, 43)
  fillRect(0, size - border, size, size, 46, 46, 43)
  fillRect(0, 0, border, size, 46, 46, 43)
  fillRect(size - border, 0, size, size, 46, 46, 43)

  // Inner surface plate #141513
  const pad = Math.round(size * 0.14)
  fillRect(pad, pad, size - pad, size - pad, 20, 21, 19)

  // Architectural Swiss mark: Left solid bone monolith (#ece8df) + Right split amber precision bar (#f0c45a) + graphite block (#2a2a27)
  const inner = size - pad * 2
  const gap = Math.max(1, Math.round(size * 0.055))
  const leftW = Math.round(inner * 0.44)

  // Top-to-bottom bone monolith on left (clean swept space)
  fillRect(pad, pad, pad + leftW, size - pad, 236, 232, 223)

  // Right-top warm amber bar (#f0c45a) — active precision reclamation indicator
  const rightX = pad + leftW + gap
  const topH = Math.round(inner * 0.34)
  fillRect(rightX, pad, size - pad, pad + topH, 240, 196, 90)

  // Right-bottom muted architectural block (#262623) with bone hairline notch
  const botY = pad + topH + gap
  fillRect(rightX, botY, size - pad, size - pad, 38, 38, 35)

  return buf
}

function buildICO(pngEntries) {
  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes each) + PNG payloads
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type 1 = ICO
  header.writeUInt16LE(pngEntries.length, 4)

  const dirEntries = []
  let offset = 6 + pngEntries.length * 16

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0 // color palette
    entry[3] = 0 // reserved
    entry.writeUInt16LE(1, 4) // color planes
    entry.writeUInt16LE(32, 6) // bpp
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    dirEntries.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)])
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngEntries = sizes.map((size) => {
  const rgba = renderIconRGBA(size)
  return { size, png: encodeRGBAtoPNG(size, size, rgba) }
})

const icoBuffer = buildICO(pngEntries)
fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer)
fs.writeFileSync(path.join(buildDir, 'icon.png'), pngEntries[pngEntries.length - 1].png)

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <rect width="256" height="256" fill="#0a0a09"/>
  <rect x="4" y="4" width="248" height="248" fill="none" stroke="#2e2e2b" stroke-width="8"/>
  <rect x="36" y="36" width="82" height="184" fill="#ece8df"/>
  <rect x="132" y="36" width="88" height="62" fill="#f0c45a"/>
  <rect x="132" y="112" width="88" height="108" fill="#262623"/>
</svg>
`
fs.writeFileSync(path.join(buildDir, 'icon.svg'), svg)
console.log('Generated build/icon.ico, build/icon.png, and build/icon.svg')
