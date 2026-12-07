import SwiftUI

// The design's three inline SVG glyphs (24 x 24 viewBox, round caps and joins), as shapes.

/// Paper plane: `M21 3 10 14` and `M21 3l-7 18-4-7-7-4z`. Stroke 2 at 16 pt in the design.
struct SendGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        path.move(to: p(21, 3)); path.addLine(to: p(10, 14))
        path.move(to: p(21, 3)); path.addLine(to: p(14, 21)); path.addLine(to: p(10, 14))
        path.addLine(to: p(3, 10)); path.closeSubpath()
        return path
    }
}

/// Microphone: rounded rect 6 x 11 at (9, 3) r3, arc `M5 11a7 7 0 0 0 14 0`, stem (12, 18) to (12, 21).
struct MicGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        path.addRoundedRect(in: CGRect(origin: p(9, 3), size: CGSize(width: 6 * s, height: 11 * s)),
                            cornerSize: CGSize(width: 3 * s, height: 3 * s))
        path.move(to: p(5, 11))
        path.addArc(center: p(12, 11), radius: 7 * s, startAngle: .degrees(180), endAngle: .degrees(0),
                    clockwise: true)
        path.move(to: p(12, 18)); path.addLine(to: p(12, 21))
        return path
    }
}

/// Tick: polyline 5,12.5 10,17.5 19,7. Stroke 2.4 at 18 pt in the design.
struct TickGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        path.move(to: p(5, 12.5)); path.addLine(to: p(10, 17.5)); path.addLine(to: p(19, 7))
        return path
    }
}

extension Shape {
    /// Strokes a glyph the way the SVGs do: round caps and joins, width in viewBox units scaled to the size.
    func glyph(size: CGFloat, lineWidth: CGFloat = 2) -> some View {
        self.stroke(style: StrokeStyle(lineWidth: lineWidth * size / 24, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
    }
}
