import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { DiskMapNode } from '@shared/types'
import { formatBytes } from '@shared/format'

interface LayoutRect {
  x: number
  y: number
  w: number
  h: number
  node: DiskMapNode
  rank: number
}

// Squarified treemap layout algorithm for clean rectilinear Swiss-industrial blocks
function computeSquarifiedLayout(
  items: DiskMapNode[],
  x: number,
  y: number,
  w: number,
  h: number
): LayoutRect[] {
  const valid = items.filter((i) => i.sizeBytes > 0)
  const total = valid.reduce((s, i) => s + i.sizeBytes, 0)
  if (total <= 0 || w <= 2 || h <= 2 || valid.length === 0) return []

  const area = w * h
  const scaled = valid.map((node, rank) => ({
    node,
    rank,
    area: (node.sizeBytes / total) * area
  }))

  const rects: LayoutRect[] = []
  let cx = x
  let cy = y
  let cw = w
  let ch = h
  let idx = 0

  const worstRatio = (row: typeof scaled, sideLen: number): number => {
    if (row.length === 0 || sideLen <= 0) return Infinity
    const sum = row.reduce((s, r) => s + r.area, 0)
    const maxA = Math.max(...row.map((r) => r.area))
    const minA = Math.min(...row.map((r) => r.area))
    const s2 = sideLen * sideLen
    return Math.max((s2 * maxA) / (sum * sum), (sum * sum) / (s2 * minA))
  }

  while (idx < scaled.length && cw > 1 && ch > 1) {
    const horizontal = cw >= ch
    const side = horizontal ? ch : cw
    const row: typeof scaled = [scaled[idx]]
    idx++

    while (idx < scaled.length) {
      const candidate = [...row, scaled[idx]]
      if (worstRatio(candidate, side) <= worstRatio(row, side)) {
        row.push(scaled[idx])
        idx++
      } else {
        break
      }
    }

    const rowArea = row.reduce((s, r) => s + r.area, 0)
    const thickness = rowArea / side

    let offset = 0
    for (const item of row) {
      const len = item.area / Math.max(0.0001, thickness)
      if (horizontal) {
        rects.push({ x: cx, y: cy + offset, w: thickness, h: len, node: item.node, rank: item.rank })
      } else {
        rects.push({ x: cx + offset, y: cy, w: len, h: thickness, node: item.node, rank: item.rank })
      }
      offset += len
    }

    if (horizontal) {
      cx += thickness
      cw -= thickness
    } else {
      cy += thickness
      ch -= thickness
    }
  }

  return rects
}

export const SquarifiedTreemap: React.FC<{
  node: DiskMapNode
  selectedPath: string | null
  onSelect: (n: DiskMapNode) => void
  onDrillDown: (n: DiskMapNode) => void
}> = ({ node, selectedPath, onSelect, onDrillDown }) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [dims, setDims] = useState({ width: 800, height: 360 })
  const [hovered, setHovered] = useState<{ rect: LayoutRect; mx: number; my: number } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width))
        const h = Math.max(240, Math.floor(entry.contentRect.height))
        setDims({ width: w, height: h })
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const rects = useMemo(() => {
    const children = (node.children && node.children.length > 0 ? node.children : [node]).slice(0, 60)
    return computeSquarifiedLayout(children, 0, 0, dims.width, dims.height)
  }, [node, dims.width, dims.height])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = dims.width * dpr
    canvas.height = dims.height * dpr
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(dpr, dpr)

    // Canvas obsidian ground
    ctx.fillStyle = '#0a0a09'
    ctx.fillRect(0, 0, dims.width, dims.height)

    // Refined tonal palette: largest block gets muted warm umber/amber accent, rest architectural charcoal ramp
    const tones = ['#2a2315', '#1d1e1b', '#171816', '#141513', '#121311', '#10110f']

    for (const r of rects) {
      const isHovered = hovered?.rect.node.path === r.node.path
      const isSelected = selectedPath === r.node.path

      let fill = r.rank === 0 ? tones[0] : tones[Math.min(tones.length - 1, 1 + (r.rank % (tones.length - 1)))]
      if (!r.node.isDir) fill = '#151513'
      if (isHovered) fill = '#292721'
      if (isSelected) fill = '#332b1a'

      const rx = r.x + 1.5
      const ry = r.y + 1.5
      const rw = Math.max(0, r.w - 3)
      const rh = Math.max(0, r.h - 3)
      const rad = rw > 12 && rh > 12 ? 3 : 0

      ctx.beginPath()
      ctx.roundRect(rx, ry, rw, rh, rad)
      ctx.fillStyle = fill
      ctx.fill()

      ctx.strokeStyle = isSelected ? '#f0c45a' : isHovered ? '#ece8df' : r.rank === 0 ? '#4d4124' : '#262623'
      ctx.lineWidth = isSelected || isHovered ? 1.5 : 1
      ctx.stroke()

      // Subtle amber top accent bar on heaviest block
      if (r.rank === 0 && rw > 24 && rh > 14) {
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(rx, ry, rw, rh, rad)
        ctx.clip()
        ctx.fillStyle = '#f0c45a'
        ctx.fillRect(rx, ry, rw, 2)
        ctx.restore()
      }

      // Draw crisp labels when block has adequate room
      if (r.w >= 64 && r.h >= 34) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(r.x + 6, r.y + 5, r.w - 12, r.h - 10)
        ctx.clip()

        ctx.font = '500 12px "Host Grotesk Variable", "Segoe UI", sans-serif'
        ctx.fillStyle = r.rank === 0 || isSelected ? '#faf8f9' : '#e5e5e4'
        ctx.fillText(r.node.name, r.x + 8, r.y + 20)

        if (r.h >= 48) {
          ctx.font = '400 11px "Host Grotesk Variable", "Segoe UI", sans-serif'
          ctx.fillStyle = r.rank === 0 ? '#f0c45a' : '#a6a6a1'
          const pct = node.sizeBytes > 0 ? ((r.node.sizeBytes / node.sizeBytes) * 100).toFixed(1) : '0.0'
          ctx.fillText(`${formatBytes(r.node.sizeBytes)} · ${pct}%`, r.x + 8, r.y + 36)
        }
        ctx.restore()
      }
    }
  }, [rects, dims, hovered, selectedPath, node.sizeBytes])

  const hitTest = (e: React.MouseEvent<HTMLCanvasElement>): LayoutRect | null => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return null
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    return rects.find((r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) ?? null
  }

  return (
    <div ref={containerRef} className="relative w-full h-[360px] bg-[#0a0a09] border border-[#232321] rounded-[8px] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        style={{ width: dims.width, height: dims.height }}
        className="block cursor-pointer"
        onMouseMove={(e) => {
          const hit = hitTest(e)
          const bounds = canvasRef.current?.getBoundingClientRect()
          if (hit && bounds) {
            setHovered({ rect: hit, mx: e.clientX - bounds.left, my: e.clientY - bounds.top })
          } else {
            setHovered(null)
          }
        }}
        onMouseLeave={() => setHovered(null)}
        onClick={(e) => {
          const hit = hitTest(e)
          if (hit) onSelect(hit.node)
        }}
        onDoubleClick={(e) => {
          const hit = hitTest(e)
          if (hit && hit.node.isDir && hit.node.children && hit.node.children.length > 0) {
            onDrillDown(hit.node)
          }
        }}
      />

      {hovered && (
        <div
          className="pointer-events-none absolute z-20 bg-[#121311] border border-[#3d3522] rounded-[8px] px-3 py-2 shadow-xl max-w-[340px]"
          style={{
            left: Math.min(dims.width - 280, Math.max(8, hovered.mx + 14)),
            top: Math.min(dims.height - 80, Math.max(8, hovered.my + 14))
          }}
        >
          <div className="text-[13px] font-medium text-[#faf8f9] truncate">{hovered.rect.node.name}</div>
          <div className="text-[12px] text-[#f0c45a] tabular-nums mt-0.5">
            {formatBytes(hovered.rect.node.sizeBytes)}{' '}
            <span className="text-[#a6a6a1]">
              ({node.sizeBytes > 0 ? ((hovered.rect.node.sizeBytes / node.sizeBytes) * 100).toFixed(1) : '0'}%)
            </span>
          </div>
          <div className="text-[11px] text-[#a6a6a1] font-mono truncate mt-0.5">{hovered.rect.node.path}</div>
          {hovered.rect.node.isDir && (
            <div className="text-[10px] text-[#8a8a85] mt-1 uppercase tracking-wider">Double-click to drill down</div>
          )}
        </div>
      )}
    </div>
  )
}
