import CoreText
import SwiftUI

/// The three bundled variable fonts. Weights are set on the `wght` axis and optical size on `opsz`
/// (equal to the point size, clamped to the font's own range: Newsreader 6 to 72, Inter 14 to 32),
/// the way a browser renders the design. Named instances are never used, so 350 is a real 350.
enum ACEFont {
    enum Family: String, Sendable, CaseIterable {
        case newsreader = "Newsreader"
        case manrope = "Manrope"
        case inter = "Inter"
    }

    static func newsreader(_ size: CGFloat, weight: CGFloat = 400, lining: Bool = false) -> Font {
        font(.newsreader, size: size, weight: weight, lining: lining)
    }

    static func manrope(_ size: CGFloat, weight: CGFloat = 400) -> Font {
        font(.manrope, size: size, weight: weight)
    }

    static func inter(_ size: CGFloat, weight: CGFloat = 400) -> Font {
        font(.inter, size: size, weight: weight)
    }

    static func font(_ family: Family, size: CGFloat, weight: CGFloat, lining: Bool = false) -> Font {
        Font(ctFont(family, size: size, weight: weight, lining: lining))
    }

    /// The CoreText font for a family at a size and `wght`. Falls back to the system font if the file is missing.
    static func ctFont(_ family: Family, size: CGFloat, weight: CGFloat, lining: Bool = false) -> CTFont {
        guard let base = BaseFonts.shared.descriptors[family] else {
            return CTFontCreateUIFontForLanguage(.system, size, nil)
                ?? CTFontCreateWithName("Helvetica" as CFString, size, nil)
        }
        var variation: [NSNumber: NSNumber] = [Axis.wght.number: NSNumber(value: Double(weight))]
        if let range = base.opszRange {
            let opsz = min(max(Double(size), range.lowerBound), range.upperBound)
            variation[Axis.opsz.number] = NSNumber(value: opsz)
        }
        var attributes: [CFString: Any] = [kCTFontVariationAttribute: variation]
        if lining {
            attributes[kCTFontFeatureSettingsAttribute] = [
                [kCTFontOpenTypeFeatureTag: "lnum", kCTFontOpenTypeFeatureValue: 1]
            ]
        }
        let descriptor = CTFontDescriptorCreateCopyWithAttributes(base.descriptor, attributes as CFDictionary)
        return CTFontCreateWithFontDescriptor(descriptor, size, nil)
    }

    /// Natural line height (ascent + descent + leading) of a font, used to turn CSS `line-height` into spacing.
    static func naturalLineHeight(_ family: Family, size: CGFloat, weight: CGFloat) -> CGFloat {
        let f = ctFont(family, size: size, weight: weight)
        return CTFontGetAscent(f) + CTFontGetDescent(f) + CTFontGetLeading(f)
    }

    /// The applied value of an axis on a font, for the weight proof in tests and previews.
    /// CoreText leaves out an axis set to its default (Newsreader's `wght` 400), so that case reads the default.
    static func appliedAxis(_ font: CTFont, _ axis: Axis) -> Double? {
        let variation = CTFontCopyVariation(font) as? [NSNumber: NSNumber]
        if let value = variation?[axis.number]?.doubleValue { return value }
        let axes = CTFontCopyVariationAxes(font) as? [[CFString: Any]] ?? []
        let match = axes.first { ($0[kCTFontVariationAxisIdentifierKey] as? NSNumber)?.uint32Value == axis.rawValue }
        return (match?[kCTFontVariationAxisDefaultValueKey] as? NSNumber)?.doubleValue
    }

    enum Axis: UInt32 {
        case wght = 0x7767_6874  // 'wght'
        case opsz = 0x6F70_737A  // 'opsz'
        var number: NSNumber { NSNumber(value: rawValue) }
    }

    /// One CoreText descriptor per bundled file, read once.
    private final class BaseFonts: @unchecked Sendable {
        struct Base {
            let descriptor: CTFontDescriptor
            let opszRange: ClosedRange<Double>?
        }

        static let shared = BaseFonts()
        let descriptors: [Family: Base]

        private init() {
            var found: [Family: Base] = [:]
            for family in Family.allCases {
                guard let url = Bundle.main.url(forResource: family.rawValue, withExtension: "ttf"),
                      let all = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor],
                      let first = all.first else { continue }
                let probe = CTFontCreateWithFontDescriptor(first, 12, nil)
                var opsz: ClosedRange<Double>?
                if let axes = CTFontCopyVariationAxes(probe) as? [[CFString: Any]] {
                    for axis in axes where (axis[kCTFontVariationAxisIdentifierKey] as? NSNumber)?.uint32Value
                        == Axis.opsz.rawValue {
                        let lo = (axis[kCTFontVariationAxisMinimumValueKey] as? NSNumber)?.doubleValue ?? 0
                        let hi = (axis[kCTFontVariationAxisMaximumValueKey] as? NSNumber)?.doubleValue ?? lo
                        opsz = lo...hi
                    }
                }
                found[family] = Base(descriptor: first, opszRange: opsz)
            }
            descriptors = found
        }
    }
}

/// A type style from the design: family, size, weight, tracking (in em, as the CSS writes it),
/// CSS line-height (multiplier) and upper-casing.
struct TextStyle: Sendable {
    let family: ACEFont.Family
    let size: CGFloat
    let weight: CGFloat
    let trackingEm: CGFloat
    let lineHeight: CGFloat?
    let uppercase: Bool
    let lining: Bool
    let font: Font

    init(_ family: ACEFont.Family, _ size: CGFloat, weight: CGFloat = 400, tracking: CGFloat = 0,
         lineHeight: CGFloat? = nil, uppercase: Bool = false, lining: Bool = false) {
        self.family = family
        self.size = size
        self.weight = weight
        self.trackingEm = tracking
        self.lineHeight = lineHeight
        self.uppercase = uppercase
        self.lining = lining
        self.font = ACEFont.font(family, size: size, weight: weight, lining: lining)
    }

    /// Letter spacing in points.
    var tracking: CGFloat { trackingEm * size }

    /// Extra space between lines so the line box matches the CSS `line-height`.
    var lineSpacing: CGFloat {
        guard let lineHeight else { return 0 }
        return max(0, size * lineHeight - ACEFont.naturalLineHeight(family, size: size, weight: weight))
    }

    /// CSS half-leading: what the line box adds above the first line and below the last, half of
    /// `size × line-height` minus the font's natural line height (negative when the line box is tighter than the
    /// font, as the Brief count's 0.86; 0 without a line-height).
    var halfLeading: CGFloat {
        guard let lineHeight else { return 0 }
        return (size * lineHeight - ACEFont.naturalLineHeight(family, size: size, weight: weight)) / 2
    }
}

/// Every type style used by the four design files.
enum ACEType {
    // Header and nav
    /// "ACE" wordmark: Manrope 500, 13, tracking 0.5em.
    static let wordmark = TextStyle(.manrope, 13, weight: 500, tracking: 0.5)
    /// Small tracked capitals (header right label, "Your day", "Decide · 3 days", "Owes you"): Inter 11, 0.22em.
    static let label = TextStyle(.inter, 11, tracking: 0.22, uppercase: true)
    /// Bottom nav: Inter 11, 0.24em, capitals.
    static let nav = TextStyle(.inter, 11, tracking: 0.24, uppercase: true)
    /// Today tiles' label and the thread source line: Inter 11, 0.2em, capitals.
    static let labelWide = TextStyle(.inter, 11, tracking: 0.2, uppercase: true)
    /// People compact count captions: Inter 11, 0.16em, capitals.
    static let labelNarrow = TextStyle(.inter, 11, tracking: 0.16, uppercase: true)
    /// The small "ACE" over assistant messages: Manrope 500, 11, 0.4em.
    static let assistantMark = TextStyle(.manrope, 11, weight: 500, tracking: 0.4)
    /// Day-card tick labels: Inter 11.
    static let tick = TextStyle(.inter, 11)

    // Newsreader
    /// The Brief's big count: Newsreader 104, weight 300, lining figures, line-height 0.86.
    static let count = TextStyle(.newsreader, 104, weight: 300, lineHeight: 0.86, lining: true)
    /// The two-line caption beside the count: Newsreader 26, 400, line-height 1.12.
    static let countCaption = TextStyle(.newsreader, 26, weight: 400, lineHeight: 1.12)
    /// Thread headline: Newsreader 26, 400, line-height 1.14.
    static let headline = TextStyle(.newsreader, 26, weight: 400, lineHeight: 1.14)
    /// Today and People titles: Newsreader 42, weight 350, line-height 1.
    static let title = TextStyle(.newsreader, 42, weight: 350, lineHeight: 1)
    /// Today row numbers "01": Newsreader 34, 300, lining.
    static let rowNumber = TextStyle(.newsreader, 34, weight: 300, lineHeight: 1, lining: true)
    /// Today tile counts: Newsreader 44, 300, lining.
    static let tileCount = TextStyle(.newsreader, 44, weight: 300, lineHeight: 1, lining: true)
    /// "All three done. The day is closed.": Newsreader 18.
    static let banner = TextStyle(.newsreader, 18, weight: 400)

    // Manrope
    /// Row titles ("Hire a second editor", Today titles, People compact names): Manrope 16, -0.01em.
    static let rowTitle = TextStyle(.manrope, 16, tracking: -0.01)
    /// "1 h 40 m" free figure: Manrope 300, 20, -0.02em.
    static let figure = TextStyle(.manrope, 20, weight: 300, tracking: -0.02)
    /// Expanded person name: Manrope 20, -0.02em.
    static let personName = TextStyle(.manrope, 20, tracking: -0.02)
    /// People compact counts: Manrope 300, 20, line-height 1.
    static let personCount = TextStyle(.manrope, 20, weight: 300, lineHeight: 1)
    /// Avatar initial, expanded (16) and compact (15): Manrope 500.
    static let initialLarge = TextStyle(.manrope, 16, weight: 500)
    static let initialSmall = TextStyle(.manrope, 15, weight: 500)

    // Inter
    /// Summary and subtitles: Inter 15, line-height 1.45.
    static let body = TextStyle(.inter, 15, lineHeight: 1.45)
    /// Thread messages and bubbles: Inter 15, line-height 1.4.
    static let message = TextStyle(.inter, 15, lineHeight: 1.4)
    /// People list rows: Inter 15.
    static let listRow = TextStyle(.inter, 15)
    /// Composer placeholder: Inter 15.
    static let composer = TextStyle(.inter, 15)
    /// Day-card line: Inter 14, line-height 1.45.
    static let line = TextStyle(.inter, 14, lineHeight: 1.45)
    /// Outline button label: Inter 14, 400.
    static let button = TextStyle(.inter, 14)
    /// Primary (ivory) button label: Inter 14, 500.
    static let buttonPrimary = TextStyle(.inter, 14, weight: 500)
    /// Details ("1 h · before noon", tile notes, person summary): Inter 13.
    static let detail = TextStyle(.inter, 13)
    /// "free" beside the figure: Inter 12.
    static let caption = TextStyle(.inter, 12)
}

extension View {
    /// Applies a design type style: font, tracking, line spacing and capitals.
    func textStyle(_ style: TextStyle) -> some View {
        self.font(style.font)
            .tracking(style.tracking)
            .lineSpacing(style.lineSpacing)
            .textCase(style.uppercase ? .uppercase : nil)
    }
}

extension View {
    /// Gives a text the CSS line box of its style: `halfLeading` above the first line and below the last.
    /// `textStyle` already sets the spacing between lines; this adds the ends.
    func cssLineBox(_ style: TextStyle) -> some View {
        padding(.vertical, style.halfLeading)
    }
}

extension Text {
    /// Text-level variant, for concatenating styled runs (`Text + Text`).
    func styled(_ style: TextStyle) -> Text {
        self.font(style.font).tracking(style.tracking)
    }
}
