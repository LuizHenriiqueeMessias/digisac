'use client'

import { useEffect, useRef } from 'react'

interface Star {
  x: number; y: number; r: number; a: number
  twinkleSpeed: number; twinkleOffset: number; color: string
}
interface Cloud {
  x: number; y: number; rx: number; ry: number; a: number; c: string
  offsetX: number; offsetY: number; driftX: number; driftY: number
}

function hexAlpha(hex: string, a: number) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r},${g},${b},${a})`
}

export function LatticeBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    if (!ctx) return

    let W = 0, H = 0
    let stars: Star[] = []
    let clouds: Cloud[] = []
    let rafId: number
    let t = 0

    function init() {
      stars = []
      clouds = []

      for (let i = 0; i < 320; i++) {
        stars.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: Math.random() < 0.92 ? Math.random() * 0.9 + 0.2 : Math.random() * 2 + 1,
          a: Math.random() * 0.5 + 0.5,
          twinkleSpeed: Math.random() * 0.02 + 0.005,
          twinkleOffset: Math.random() * Math.PI * 2,
          color: Math.random() < 0.15 ? '#b8cfe8' : '#dce0e6',
        })
      }

      const positions = [
        { x: W * 0.72, y: H * 0.22, rx: W * 0.38, ry: H * 0.32, a: 0.13, c: '#3a5a8a' },
        { x: W * 0.55, y: H * 0.55, rx: W * 0.45, ry: H * 0.38, a: 0.09, c: '#2b4c7e' },
        { x: W * 0.30, y: H * 0.35, rx: W * 0.32, ry: H * 0.28, a: 0.07, c: '#567ebb' },
        { x: W * 0.80, y: H * 0.70, rx: W * 0.35, ry: H * 0.30, a: 0.08, c: '#3a5a8a' },
        { x: W * 0.15, y: H * 0.65, rx: W * 0.28, ry: H * 0.35, a: 0.06, c: '#2b4c7e' },
        { x: W * 0.60, y: H * 0.15, rx: W * 0.30, ry: H * 0.22, a: 0.10, c: '#4a6e9e' },
        { x: W * 0.40, y: H * 0.80, rx: W * 0.40, ry: H * 0.25, a: 0.07, c: '#567ebb' },
        { x: W * 0.85, y: H * 0.40, rx: W * 0.22, ry: H * 0.30, a: 0.11, c: '#dce0e6' },
      ]

      positions.forEach(p => {
        clouds.push({
          ...p,
          offsetX: 0, offsetY: 0,
          driftX: (Math.random() - 0.5) * 0.012,
          driftY: (Math.random() - 0.5) * 0.008,
        })
      })
    }

    function drawNebula() {
      clouds.forEach(c => {
        c.offsetX += c.driftX
        c.offsetY += c.driftY
        if (Math.abs(c.offsetX) > 30) c.driftX *= -1
        if (Math.abs(c.offsetY) > 20) c.driftY *= -1

        const cx = c.x + c.offsetX
        const cy = c.y + c.offsetY
        const maxR = Math.max(c.rx, c.ry)

        const g1 = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR)
        g1.addColorStop(0, hexAlpha(c.c, c.a))
        g1.addColorStop(0.5, hexAlpha(c.c, c.a * 0.4))
        g1.addColorStop(1, hexAlpha(c.c, 0))

        ctx.save()
        ctx.translate(cx, cy)
        ctx.scale(c.rx / maxR, c.ry / maxR)
        ctx.fillStyle = g1
        ctx.beginPath()
        ctx.arc(0, 0, maxR, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        if (c.a > 0.09) {
          const g2 = ctx.createRadialGradient(cx, cy, 0, cx, cy, c.rx * 0.4)
          g2.addColorStop(0, hexAlpha('#dce0e6', c.a * 0.6))
          g2.addColorStop(0.4, hexAlpha(c.c, c.a * 0.3))
          g2.addColorStop(1, hexAlpha(c.c, 0))
          ctx.fillStyle = g2
          ctx.beginPath()
          ctx.ellipse(cx, cy, c.rx * 0.4, c.ry * 0.4, 0, 0, Math.PI * 2)
          ctx.fill()
        }
      })
    }

    function drawStars() {
      stars.forEach(s => {
        const twinkle = 0.6 + 0.4 * Math.sin(t * s.twinkleSpeed * 60 + s.twinkleOffset)
        const alpha = s.a * twinkle

        ctx.save()
        ctx.globalAlpha = alpha
        ctx.fillStyle = s.color
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
        ctx.fill()

        if (s.r > 1.5) {
          const gHalo = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 4)
          gHalo.addColorStop(0, hexAlpha('#b8cfe8', 0.25))
          gHalo.addColorStop(1, hexAlpha('#b8cfe8', 0))
          ctx.fillStyle = gHalo
          ctx.beginPath()
          ctx.arc(s.x, s.y, s.r * 4, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      })
    }

    function drawMilkyWay() {
      const g = ctx.createLinearGradient(W * 0.3, 0, W * 0.8, H)
      g.addColorStop(0, 'rgba(86,126,187,0)')
      g.addColorStop(0.3, 'rgba(86,126,187,0.06)')
      g.addColorStop(0.5, 'rgba(180,200,220,0.05)')
      g.addColorStop(0.7, 'rgba(86,126,187,0.04)')
      g.addColorStop(1, 'rgba(86,126,187,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    }

    function draw() {
      rafId = requestAnimationFrame(draw)
      t += 0.016

      ctx.fillStyle = '#1f1f20'
      ctx.fillRect(0, 0, W, H)

      const vignette = ctx.createRadialGradient(
        W * 0.55, H * 0.45, 0,
        W * 0.55, H * 0.45, Math.max(W, H) * 0.75,
      )
      vignette.addColorStop(0, 'rgba(30,35,50,0)')
      vignette.addColorStop(0.6, 'rgba(20,22,30,0.3)')
      vignette.addColorStop(1, 'rgba(10,10,14,0.85)')
      ctx.fillStyle = vignette
      ctx.fillRect(0, 0, W, H)

      drawMilkyWay()
      drawNebula()
      drawStars()
    }

    function resize() {
      const currentCanvas = canvasRef.current
      if (!currentCanvas) return

      W = currentCanvas.width = window.innerWidth
      H = currentCanvas.height = window.innerHeight
      init()
    }

    window.addEventListener('resize', resize)
    resize()

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) {
      t = 1
      ctx.fillStyle = '#1f1f20'
      ctx.fillRect(0, 0, W, H)
      drawMilkyWay()
      drawNebula()
      drawStars()
    } else {
      draw()
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return (
    <>
      <canvas ref={canvasRef} id="bg-canvas" className="login-bg-canvas" />
      <div className="login-vignette" />
    </>
  )
}
