import AppKit
import ImageIO
// Windows icons: the glyph (pocket-glyph.svg) on a circle just big enough to hold the ball. No tile.
// Writes ../icon.ico (dark) plus win-*.ico and win-*.png here (and copies for the in-app picker). Mono: the ball in the color of the ring.
// usage: swift render-disc.swift   (from this folder)
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let rgb = { (r: Double, g: Double, b: Double) in CGColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: 1) }

func draw(_ px: Int, dark: Bool, mono: Bool) -> Data {
  let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  let c = CGPoint(x: 500, y: 524), r = 224.0, stroke = 68.0
  // The ball reaches 286 from the centre (224 + its radius of 62): the circle goes a little past it.
  let fill = 306.0
  let half = fill + 2
  let s = Double(px) / (2 * half)
  ctx.translateBy(x: 0, y: CGFloat(px)); ctx.scaleBy(x: s, y: -s)
  ctx.translateBy(x: half - c.x, y: half - c.y)

  ctx.saveGState()
  ctx.addEllipse(in: CGRect(x: c.x - fill, y: c.y - fill, width: 2 * fill, height: 2 * fill)); ctx.clip()
  let colors = dark ? [rgb(0, 0, 0), rgb(0, 0, 0)] : [rgb(0xEC, 0xEF, 0xF1), rgb(0xE4, 0xE8, 0xEA)]
  let grad = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: [0, 1])!
  ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: c.y - fill), end: CGPoint(x: 0, y: c.y + fill), options: [])
  ctx.restoreGState()
  if dark {
    // Hairline edge, so the circle still reads on a dark taskbar.
    ctx.setStrokeColor(rgb(58, 59, 63)); ctx.setLineWidth(5)
    ctx.strokeEllipse(in: CGRect(x: c.x - fill + 2.5, y: c.y - fill + 2.5, width: 2 * fill - 5, height: 2 * fill - 5))
  }

  let a0 = atan2(477.4 - c.y, 719.1 - c.x), a1 = atan2(300.1 - c.y, 507.8 - c.x) + 2 * .pi
  ctx.addArc(center: c, radius: r, startAngle: a0, endAngle: a1, clockwise: false)
  let ink = dark ? rgb(255, 255, 255) : rgb(0x0D, 0x0E, 0x10)
  ctx.setStrokeColor(ink); ctx.setLineWidth(stroke); ctx.setLineCap(.round); ctx.strokePath()
  ctx.setFillColor(mono ? ink : rgb(0xF5, 0xB9, 0x46))
  ctx.fillEllipse(in: CGRect(x: 644 - 62, y: 352.4 - 62, width: 124, height: 124))

  let out = NSMutableData()
  let dest = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); CGImageDestinationFinalize(dest)
  return out as Data
}

/// Each size drawn on its own (sharper than shrinking), including those of 125% and 150% displays.
func ico(_ sizes: [Int], dark: Bool, mono: Bool) -> Data {
  let images = sizes.map { draw($0, dark: dark, mono: mono) }
  var d = Data()
  func u16(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { d.append(contentsOf: $0) } }
  func u32(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
  u16(0); u16(1); u16(sizes.count)
  var offset = 6 + 16 * sizes.count
  for (size, image) in zip(sizes, images) {
    d.append(contentsOf: [UInt8(size % 256), UInt8(size % 256), 0, 0]); u16(1); u16(32); u32(image.count); u32(offset)
    offset += image.count
  }
  images.forEach { d.append($0) }
  return d
}

func write(_ data: Data, _ path: String) { try! data.write(to: URL(fileURLWithPath: path)) }
let sizes = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 96, 128, 256]
for dark in [true, false] {
  for mono in [false, true] {
    let name = (dark ? "dark" : "light") + (mono ? "-mono" : "")
    write(ico(sizes, dark: dark, mono: mono), dark && !mono ? "../icon.ico" : "win-\(name).ico")
    write(draw(512, dark: dark, mono: mono), "win-\(name).png")
    write(draw(192, dark: dark, mono: mono), "../../../../app/assets/images/icon-windows-\(name).png")
  }
}
