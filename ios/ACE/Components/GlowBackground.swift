import SwiftUI

/// Each screen's radial accent glow over the ground colour, transcribed from the design's CSS
/// `radial-gradient(<rx> <ry> at <x> <y>, rgba(217,119,87,a), transparent <stop>)`:
/// an ellipse with radii rx (of width) and ry (of height), centred at (x, y), fading out at `stop`.
enum ScreenGlow: Sendable {
    /// Main.dc.html: 120% 55% at 50% -8%, 0.16, 62%.
    case brief
    /// Thread.dc.html: 110% 45% at 50% 108%, 0.14, 64%.
    case thread
    /// Today.dc.html: 120% 50% at 100% -6%, 0.15, 62%.
    case today
    /// People.dc.html: 120% 50% at 0% -6%, 0.15, 62%.
    case people

    struct Spec {
        let radiusX: CGFloat
        let radiusY: CGFloat
        let centerX: CGFloat
        let centerY: CGFloat
        let alpha: Double
        let stop: CGFloat
    }

    var spec: Spec {
        switch self {
        case .brief: Spec(radiusX: 1.2, radiusY: 0.55, centerX: 0.5, centerY: -0.08, alpha: 0.16, stop: 0.62)
        case .thread: Spec(radiusX: 1.1, radiusY: 0.45, centerX: 0.5, centerY: 1.08, alpha: 0.14, stop: 0.64)
        case .today: Spec(radiusX: 1.2, radiusY: 0.5, centerX: 1.0, centerY: -0.06, alpha: 0.15, stop: 0.62)
        case .people: Spec(radiusX: 1.2, radiusY: 0.5, centerX: 0.0, centerY: -0.06, alpha: 0.15, stop: 0.62)
        }
    }
}

/// Ground colour plus the screen's glow, filling the whole screen (safe areas included).
struct GlowBackground: View {
    let glow: ScreenGlow

    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(ACEColor.ground))
            let s = glow.spec
            let rx = s.radiusX * size.width
            let ry = s.radiusY * size.height
            var ellipse = context
            ellipse.translateBy(x: s.centerX * size.width, y: s.centerY * size.height)
            ellipse.scaleBy(x: rx, y: ry)
            // In unit space the ellipse is a circle of radius 1; the gradient runs from the centre to the edge.
            let gradient = Gradient(stops: [
                .init(color: ACEColor.accent.opacity(s.alpha), location: 0),
                .init(color: ACEColor.accent.opacity(0), location: s.stop),
            ])
            ellipse.fill(Path(ellipseIn: CGRect(x: -1, y: -1, width: 2, height: 2)),
                         with: .radialGradient(gradient, center: .zero, startRadius: 0, endRadius: 1))
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}
