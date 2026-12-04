import AppKit
import Foundation

let width = 1440
let height = 1600
guard CommandLine.arguments.count == 5,
      let brandIcon = NSImage(contentsOfFile: CommandLine.arguments[1]) else {
    fputs("Usage: swift render-install-guide.swift <icon.png> <output.png> <command> <minimum-macOS>\n", stderr)
    exit(2)
}
let minimumMacOS = CommandLine.arguments[4]

func color(_ hex: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: 1)
}

func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> NSRect {
    NSRect(x: x, y: CGFloat(height) - y - h, width: w, height: h)
}

func round(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat,
           radius: CGFloat, fill: UInt32, border: UInt32? = nil) {
    let path = NSBezierPath(roundedRect: box(x, y, w, h), xRadius: radius, yRadius: radius)
    color(fill).setFill()
    path.fill()
    if let border {
        color(border).setStroke()
        path.lineWidth = 2
        path.stroke()
    }
}

func label(_ value: String, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat,
           size: CGFloat, weight: NSFont.Weight = .regular,
           ink: UInt32 = 0x36262D, alignment: NSTextAlignment = .left) {
    let style = NSMutableParagraphStyle()
    style.alignment = alignment
    style.lineBreakMode = .byClipping
    let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: size, weight: weight),
        .foregroundColor: color(ink),
        .paragraphStyle: style
    ]
    let content = value as NSString
    precondition(content.size(withAttributes: attributes).width <= w, "Text is too wide: \(value)")
    content.draw(in: box(x, y, w, size * 1.6), withAttributes: attributes)
}

func line(_ points: [(CGFloat, CGFloat)], ink: UInt32, stroke: CGFloat = 4) {
    let path = NSBezierPath()
    path.move(to: CGPoint(x: points[0].0, y: CGFloat(height) - points[0].1))
    for (x, y) in points.dropFirst() {
        path.line(to: CGPoint(x: x, y: CGFloat(height) - y))
    }
    path.lineWidth = stroke
    path.lineCapStyle = .round
    path.lineJoinStyle = .round
    color(ink).setStroke()
    path.stroke()
}

func arrow(_ x: CGFloat, _ end: CGFloat, _ y: CGFloat) {
    line([(x, y), (end, y), (end - 13, y - 12)], ink: 0xB65359)
    line([(end, y), (end - 13, y + 12)], ink: 0xB65359)
}

func step(_ number: String, _ title: String, y: CGFloat) {
    round(110, y, 51, 51, radius: 17, fill: 0xFCE2DC)
    label(number, 110, y + 7, 51, size: 28, weight: .semibold, ink: 0x973742, alignment: .center)
    label(title, 182, y - 1, 1100, size: 42, weight: .semibold)
}

func icon(_ x: CGFloat, _ y: CGFloat, _ size: CGFloat) {
    brandIcon.draw(in: box(x, y, size, size),
                   from: .zero, operation: .sourceOver, fraction: 1)
}

let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
let graphics = NSGraphicsContext(bitmapImageRep: bitmap)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = graphics
graphics.imageInterpolation = .high

color(0xFFF7F2).setFill()
box(0, 0, CGFloat(width), CGFloat(height)).fill()
round(68, 57, 1304, 137, radius: 34, fill: 0xFFE7DF)
icon(100, 79, 92)
label("小伴 macOS 安装指南", 224, 71, 1105, size: 57, weight: .bold)
label("Apple 芯片 · macOS \(minimumMacOS) 或更新版本", 227, 139, 1000, size: 26, weight: .medium, ink: 0x6B4A4C)

round(68, 222, 1304, 438, radius: 34, fill: 0xFFFFFF, border: 0xF0DDD5)
step("1", "解压并安装小伴", y: 255)
round(110, 329, 1220, 231, radius: 26, fill: 0xFFF5F0)

round(228, 346, 143, 140, radius: 38, fill: 0xFFFFFF)
round(258, 365, 82, 101, radius: 17, fill: 0xFADCD4, border: 0xB96764)
line([(299, 368), (299, 409)], ink: 0xB96764, stroke: 3)
for offset in [0.0, 10.0, 20.0, 30.0] {
    let x = offset.truncatingRemainder(dividingBy: 20) == 0 ? 291.0 : 299.0
    line([(x, 374 + offset), (x + 8, 374 + offset)], ink: 0xB96764, stroke: 3)
}
round(269, 421, 60, 30, radius: 8, fill: 0xA24951)
label("ZIP", 269, 425, 60, size: 17, weight: .bold, ink: 0xFFFFFF, alignment: .center)
label("下载的 ZIP", 193, 502, 212, size: 27, weight: .semibold, alignment: .center)

arrow(443, 575, 435)
label("双击解压", 405, 389, 210, size: 24, weight: .medium, ink: 0x7B4141, alignment: .center)

round(649, 346, 142, 140, radius: 38, fill: 0xFFFFFF)
icon(669, 365, 102)
label("小伴.app", 610, 502, 220, size: 27, weight: .semibold, alignment: .center)

arrow(864, 998, 435)
label("拖入", 826, 389, 210, size: 24, weight: .medium, ink: 0x7B4141, alignment: .center)

round(1069, 346, 143, 140, radius: 38, fill: 0xFFFFFF)
round(1087, 380, 60, 37, radius: 11, fill: 0x7891D2)
round(1087, 392, 105, 70, radius: 12, fill: 0x7891D2)
round(1087, 404, 105, 58, radius: 12, fill: 0xAABDEE, border: 0x7089C7)
line([(1114, 419), (1157, 419)], ink: 0xECF3FF)
label("应用程序", 1035, 502, 212, size: 27, weight: .semibold, alignment: .center)

label("在访达的「应用程序」中双击小伴。能打开就安装完成。", 110, 592, 1220,
      size: 29, weight: .medium, ink: 0x5F4145)

round(68, 684, 1304, 766, radius: 34, fill: 0xFFFFFF, border: 0xF0DDD5)
step("2", "首次打开被拦截时", y: 717)
label("确认安装包来自小伴官方渠道后，以下两种方法任选其一。", 110, 787, 1220,
      size: 28, ink: 0x5F4145)

round(110, 837, 1220, 258, radius: 25, fill: 0xFFF3EE)
round(135, 858, 108, 43, radius: 13, fill: 0xF9DDD4)
label("方法一", 135, 867, 108, size: 23, weight: .semibold,
      ink: 0x873943, alignment: .center)
label("在系统设置中放行", 267, 859, 1000, size: 33, weight: .semibold)

label("系统设置   ›   隐私与安全性   ›   安全性", 138, 927, 902, size: 29,
      weight: .semibold, ink: 0x71383D)
round(1060, 907, 246, 57, radius: 17, fill: 0xA63F4B)
label("仍要打开", 1060, 920, 246, size: 26, weight: .semibold,
      ink: 0xFFFFFF, alignment: .center)
label("关闭系统提示，按上面的路径点「仍要打开」，再确认打开。", 138, 972, 1168,
      size: 25, ink: 0x5F4145)
line([(137, 1017), (1304, 1017)], ink: 0xEEDAD4, stroke: 2)
label("macOS 12", 138, 1037, 146, size: 23, weight: .semibold, ink: 0x824049)
label("系统偏好设置 → 安全性与隐私 → 通用，也可找到「仍要打开」。", 284, 1036, 1015,
      size: 24, ink: 0x5F4145)

round(110, 1117, 1220, 290, radius: 25, fill: 0xFAF4F2)
round(135, 1138, 108, 43, radius: 13, fill: 0xF9DDD4)
label("方法二", 135, 1147, 108, size: 23, weight: .semibold,
      ink: 0x873943, alignment: .center)
label("使用终端命令", 267, 1139, 1000, size: 33, weight: .semibold)
label("打开「终端」，粘贴下面的命令并按回车，再从「应用程序」打开小伴。", 138, 1199, 1168,
      size: 25, ink: 0x5F4145)

round(135, 1246, 1170, 71, radius: 16, fill: 0x39292E)
let installCommand = CommandLine.arguments[3] as NSString
let commandAttributes: [NSAttributedString.Key: Any] = [
    .font: NSFont.monospacedSystemFont(ofSize: 25, weight: .medium),
    .foregroundColor: color(0xFFF6EF)
]
precondition(installCommand.size(withAttributes: commandAttributes).width <= 1116)
installCommand.draw(in: box(163, 1267, 1116, 43), withAttributes: commandAttributes)
label("命令可从同文件夹里的「安装命令.txt」直接复制。", 138, 1340, 1168,
      size: 24, ink: 0x6B4A4C)

round(68, 1474, 1304, 71, radius: 22, fill: 0xFFE7DF)
label("更新小伴", 110, 1494, 170, size: 25, weight: .semibold, ink: 0x823840)
label("先退出旧版，再将新版拖入「应用程序」。访达询问时选择「替换」。", 278, 1493, 1060,
      size: 25, ink: 0x5F4145)

graphics.flushGraphics()
NSGraphicsContext.restoreGraphicsState()
let output = URL(fileURLWithPath: CommandLine.arguments[2])
guard let png = bitmap.representation(using: .png, properties: [:]) else {
    fatalError("Unable to encode the macOS installation guide")
}
try png.write(to: output, options: .atomic)
