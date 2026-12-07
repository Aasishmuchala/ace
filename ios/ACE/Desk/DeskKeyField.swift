import SwiftUI
import UIKit

/// The paste field for a desk key or the full code text: dots, no autocorrection, no spell check, no capitals,
/// no smart quotes, dashes or spacing (a typed or pasted code must reach the rules exactly as written).
/// No content type, so the system never offers to save it as a password. Drawn in the composer's type (Inter 15)
/// inside `fieldBox()`.
struct DeskKeyField: UIViewRepresentable {
    @Binding var text: String
    var placeholder: String
    var onSubmit: @MainActor () -> Void

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.isSecureTextEntry = true
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.autocapitalizationType = .none
        field.smartQuotesType = .no
        field.smartDashesType = .no
        field.smartInsertDeleteType = .no
        field.textContentType = nil
        field.returnKeyType = .go
        let font = ACEFont.ctFont(.inter, size: ACEType.composer.size, weight: ACEType.composer.weight) as UIFont
        field.font = font
        field.textColor = UIColor(ACEColor.ivory)
        field.tintColor = UIColor(ACEColor.accent)
        field.attributedPlaceholder = NSAttributedString(
            string: placeholder, attributes: [.foregroundColor: UIColor(ACEColor.dim), .font: font])
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.text != text { field.text = text }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    @MainActor
    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: DeskKeyField

        init(parent: DeskKeyField) {
            self.parent = parent
        }

        @objc func changed(_ field: UITextField) {
            parent.text = field.text ?? ""
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            parent.onSubmit()
            return false
        }
    }
}
