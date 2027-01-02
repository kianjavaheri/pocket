import AppKit
import ImageIO
// Mac app tiles (Windows: render-disc.swift): pocket-tile.svg geometry inside a margin (macOS grid: 824 px tile at 100 px).
// usage: tile <out.png> <dark|light> <margin px> <corner radius px> [mono: the ball in the color of the ring]
// The dark ones, black: `100 185` for the Mac (then `npx tauri icon` for its sizes, without its icon.ico), `0 0` for
// app/assets/images/icon-dark.png, `22 220` for favicon.png there (196 px).
let a = CommandLine.arguments
let out = a[1], dark = a[2] == "dark", margin = CGFloat(Double(a[3])!), radius = CGFloat(Double(a[4])!)
let px = 1024
let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.translateBy(x: 0, y: CGFloat(px)); ctx.scaleBy(x: 1, y: -1)
let side = CGFloat(px) - 2 * margin
let tile = CGRect(x: margin, y: margin, width: side, height: side)
let shape = CGPath(roundedRect: tile, cornerWidth: radius, cornerHeight: radius, transform: nil)
let rgb = { (r: Double, g: Double, b: Double, al: Double) in CGColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: al) }
// Soft drop shadow like system icons (only when there's room for it).
if margin > 40 {
  ctx.saveGState()
  ctx.setShadow(offset: CGSize(width: 0, height: 10), blur: 28, color: rgb(0, 0, 0, 0.35))
  ctx.addPath(shape); ctx.setFillColor(rgb(0, 0, 0, 1)); ctx.fillPath()
  ctx.restoreGState()
}
ctx.saveGState()
ctx.addPath(shape); ctx.clip()
let top = dark ? rgb(0, 0, 0, 1) : rgb(0xEC, 0xEF, 0xF1, 1)
let bottom = dark ? rgb(0, 0, 0, 1) : rgb(0xE4, 0xE8, 0xEA, 1)
let grad = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [top, bottom] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: tile.minY), end: CGPoint(x: 0, y: tile.maxY), options: [])
ctx.restoreGState()
if dark && radius > 0 {
  // Hairline edge so a black tile still reads on a dark Dock/taskbar.
  ctx.addPath(CGPath(roundedRect: tile.insetBy(dx: 1.5, dy: 1.5), cornerWidth: radius - 1.5, cornerHeight: radius - 1.5, transform: nil))
  ctx.setStrokeColor(rgb(255, 255, 255, 0.14)); ctx.setLineWidth(3); ctx.strokePath()
}
// Glyph from the 1024 artwork, scaled into the tile.
let s = side / 1024
ctx.translateBy(x: margin, y: margin); ctx.scaleBy(x: s, y: s)
let ink = dark ? rgb(255, 255, 255, 1) : rgb(0x0D, 0x0E, 0x10, 1)
ctx.setFillColor(ink); ctx.setStrokeColor(ink)
let a0 = atan2(477.4 - 524.0, 719.1 - 500.0), a1 = atan2(300.1 - 524.0, 507.8 - 500.0) + 2 * .pi
let p = CGMutablePath(); let n = 600
for i in 0...n { let t = a0 + (a1 - a0) * Double(i) / Double(n); let pt = CGPoint(x: 500 + 224 * cos(t), y: 524 + 224 * sin(t)); i == 0 ? p.move(to: pt) : p.addLine(to: pt) }
ctx.addPath(p); ctx.setLineWidth(68); ctx.setLineCap(.round); ctx.strokePath()
ctx.setFillColor(a.count > 5 ? ink : rgb(0xF5, 0xB9, 0x46, 1))
ctx.fillEllipse(in: CGRect(x: 644 - 62, y: 352.4 - 62, width: 124, height: 124))
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out) as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); CGImageDestinationFinalize(dest)
