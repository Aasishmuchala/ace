import ACEKit
import Foundation
import SwiftUI

enum BriefCard {
    /// The design's cards are content-box: the 1 px border sits outside the padding, so content starts 17 in
    /// (16 padding + 1 border). `CardContainer` draws its border inside its padding, so Brief adds this.
    static let border: CGFloat = 1
}

extension View {
    /// Fades the scrolling region's top and bottom edges, so cards slide under the summary and the composer
    /// instead of being cut by a hard line.
    func briefScrollFade(top: CGFloat = 12, bottom: CGFloat = 16) -> some View {
        mask {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: top)
                Rectangle().fill(.black)
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: bottom)
            }
        }
    }

    /// Gives a text the CSS line box of its style: half the difference between `size × line-height` and the
    /// font's natural line height above and below (negative for the count's 0.86, as in the design).
    /// `textStyle` already sets the spacing between lines; this adds the half-leading at the ends.
    func briefLineBox(_ style: TextStyle) -> some View {
        let half: CGFloat = {
            guard let lineHeight = style.lineHeight else { return 0 }
            let natural = ACEFont.naturalLineHeight(style.family, size: style.size, weight: style.weight)
            return (style.size * lineHeight - natural) / 2
        }()
        return padding(.vertical, half)
    }

    /// The loading look: the same layout, its words drawn as dim blocks, nothing tappable.
    func briefPlaceholderLook() -> some View {
        self.redacted(reason: .placeholder)
            .opacity(0.45)
            .disabled(true)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

extension Brief {
    /// What Brief draws before the first state arrives: the design's shape with neutral words, a fully busy bar
    /// and two rows, shown through `briefPlaceholderLook()`.
    static let placeholder: Brief = {
        let json = """
        {
          "greeting": "Good morning",
          "count": 0,
          "count_caption": "need you\\ntoday",
          "summary": "Reading your day.",
          "day": {
            "calendar_known": false, "free_minutes": 0, "free_label": "0 h", "segments": [{"minutes": 720, "free": false}],
            "tick_labels": ["8", "12", "4", "8"], "needed_minutes": 0, "line_accent": "", "line_rest": "Reading your day.",
            "buttons": []
          },
          "choices": [],
          "close": null,
          "rows": [
            {"item_id": "placeholder-1", "kind": "decide", "label": "Decide", "label_detail": "", "detail_accent": false,
             "title": "Waiting for ACE", "buttons": []},
            {"item_id": "placeholder-2", "kind": "chase", "label": "Chase", "label_detail": "", "detail_accent": false,
             "title": "Waiting for ACE", "buttons": []}
          ]
        }
        """
        do {
            return try JSONDecoder().decode(Brief.self, from: Data(json.utf8))
        } catch {
            preconditionFailure("Brief placeholder does not decode: \(error)")
        }
    }()
}
