import ACEKit
import Foundation
import Observation

/// The reply sheet's work (contract 4.21, 4.26), written as one explicit state machine so it can be read off that no
/// path drafts twice or sends twice.
///
/// ```
///             open
///              │ mailThread (a read; nothing is made)
///              ▼
///          loading ──failure──▶ unreadable (sentence; Done)
///              │ answer
///              ▼
///            ready ◀── he edits the text and the "also to the others" toggle here only
///     tap Send │ │ tap Save as draft         (the text locks on leaving `ready`, for good)
///              ▼ ▼
///      drafting(intent) ── one mailDraft ──failure──▶ draftFailed(intent) ──tap Try again──▶ drafting(intent)
///              │ draft id and ticket                   (`mail_busy`, `mail_unreachable`, `mail_auth`, no answer)
///              │                                    └─failure, any other code──▶ ended (sentence; Done)
///   intent save├──────────────────────────────▶ saved ("Saved in Gmail drafts."; Done, Open Gmail)
///   intent send▼
///      sending(draft) ── one mailSend ──ok──▶ sent ("Sent."; Done; the button id goes into MailSentStore)
///              │      ├─no answer──▶ unsure(draft) ──tap Try again──▶ sending(the same draft)
///              │      ├─`mail_busy`, `mail_unreachable`, `mail_auth`──▶ sendFailed(draft) ──tap Try again──▶ sending(the same draft)
///              │      └─any other code──▶ ended (sentence; Done)
/// ```
///
/// - Only `send()` and `save()` move the machine forward, and only the sheet's two buttons call them. Each checks the
///   phase and moves it on before its first `await`, so a second tap while a request is in flight finds a phase that
///   takes no tap and does nothing. One tap is at most one `mailDraft` and one `mailSend`.
/// - `mailSend` is only ever called with a draft held by `sending`, which only `drafting` (a fresh draft) and the
///   retries of `unsure` and `sendFailed` (the same draft and ticket) enter. No state after a draft exists can make
///   another draft. The server sends a draft at most once (a repeat answers `mail_gone`), so a repeat is safe.
/// - Nothing here runs on a timer, repeats by itself or starts on open except the read.
/// - Once a draft was asked for, the model is kept for its button (in memory) and the sheet reopens on it, so closing
///   the sheet and opening the card again cannot start a second draft beside a first one.
/// - Every error of a mail route goes to `AppModel.mailRouteFailed` (which tells the Gmail session only for
///   `mail_auth`); the sheet itself offers no reconnect.
@MainActor
@Observable
final class MailReplyModel {
    enum Intent: Equatable {
        case send
        case save
    }

    enum Phase: Equatable {
        /// `mailThread` in flight. Send and Save are off.
        case loading
        /// The thread could not be read: its sentence. Nothing can be made from here.
        case unreadable(String, openGmail: Bool)
        /// The thread is known; the text and the toggle can change.
        case ready
        /// `mailDraft` in flight for this tap.
        case drafting(Intent)
        /// The draft call failed with a code worth repeating; "Try again" repeats the draft call (no draft id is known).
        case draftFailed(Intent, String)
        /// `mailSend` in flight with this draft.
        case sending(MailDraft)
        /// The send was answered with a code worth repeating; "Try again" sends the same draft and ticket.
        case sendFailed(MailDraft, String)
        /// The send got no answer; "Try again" sends the same draft and ticket.
        case unsure(MailDraft)
        case sent
        case saved
        /// The sheet's work is over: the sentence and "Done" (and "Open Gmail" for `mail_cannot_reply`).
        case ended(String, openGmail: Bool)
    }

    static let sentSentence = "Sent."
    static let savedSentence = "Saved in Gmail drafts."
    static let unsureSentence = "Not sure it went. Check Sent in Gmail before trying again."
    /// The server takes a body of 1 to 5000 characters.
    static let bodyLimit = 5000
    /// The codes after which a draft or a send is worth repeating (4.26); every other code ends the sheet's work.
    static let repeatCodes: Set<String> = [MailErrorCode.busy, MailErrorCode.unreachable, MailErrorCode.auth]

    let action: MailReplyAction
    /// The card's button id (`mail:reply:{thread_id}:{h}`), recorded in `MailSentStore` once sent.
    let buttonID: String?

    private(set) var phase: Phase = .loading
    /// The thread as the server read it: the real recipient, the others, the subject and `basis`.
    private(set) var thread: MailThread?
    /// The text on screen. It changes only in `ready`.
    var body: String {
        get { storedBody }
        set { if isEditable { storedBody = String(newValue.prefix(Self.bodyLimit)) } }
    }
    /// "Also to the {n} others". It changes only in `ready`.
    var all: Bool {
        get { storedAll }
        set { if isEditable { storedAll = newValue } }
    }

    private var storedBody: String
    private var storedAll = false
    /// The text and toggle as they were at the first tap; every draft call sends exactly these.
    @ObservationIgnored private var locked: (body: String, all: Bool)?
    @ObservationIgnored private var didStartLoading = false

    private let api: any ACEAPI
    private let app: AppModel

    /// Models whose draft was asked for, by button id, so the sheet reopens on them.
    private static var kept: [String: MailReplyModel] = [:]

    /// The model for a card: the kept one when a draft was already asked for from this card, else a new one.
    static func forCard(action: MailReplyAction, buttonID: String?, app: AppModel) -> MailReplyModel {
        if let buttonID, let model = kept[buttonID] { return model }
        return MailReplyModel(action: action, buttonID: buttonID, api: app.api, app: app)
    }

    init(action: MailReplyAction, buttonID: String?, api: any ACEAPI, app: AppModel) {
        self.action = action
        self.buttonID = buttonID
        self.api = api
        self.app = app
        storedBody = String(action.body.prefix(Self.bodyLimit))
    }

    // MARK: What the sheet reads

    /// True only in `ready`: the editor and the toggle are open.
    var isEditable: Bool { phase == .ready }

    /// True while a request is in flight; every button is off.
    var isBusy: Bool {
        switch phase {
        case .loading, .drafting, .sending: true
        default: false
        }
    }

    /// The text holds something to send.
    var hasText: Bool { !storedBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// The sentence in `mail.reply.note`, if any.
    var note: String? {
        switch phase {
        case .loading, .ready, .drafting, .sending: nil
        case .unreadable(let sentence, _), .draftFailed(_, let sentence), .sendFailed(_, let sentence),
             .ended(let sentence, _): sentence
        case .unsure: Self.unsureSentence
        case .sent: Self.sentSentence
        case .saved: Self.savedSentence
        }
    }

    /// The tap "Try again" repeats, when the phase has one.
    var tryAgainIntent: Intent? {
        switch phase {
        case .draftFailed(let intent, _): intent
        case .sendFailed, .unsure: .send
        default: nil
        }
    }

    /// True once the work is over: the buttons give way to "Done".
    var isFinished: Bool {
        switch phase {
        case .unreadable, .sent, .saved, .ended: true
        default: false
        }
    }

    /// "Open Gmail" shows after a saved draft and for `mail_cannot_reply`.
    var offersGmail: Bool {
        switch phase {
        case .saved: true
        case .unreadable(_, let open), .ended(_, let open): open
        default: false
        }
    }

    // MARK: The read on open

    /// Reads the thread once (who the reply goes to). Makes nothing.
    func load() async {
        guard phase == .loading, !didStartLoading else { return }
        didStartLoading = true
        do {
            let read = try await api.mailThread(threadID: action.threadID)
            guard phase == .loading else { return }
            thread = read
            phase = .ready
        } catch {
            guard phase == .loading else { return }
            let failure = Self.apiError(error)
            phase = .unreadable(failure.message, openGmail: failure.code == MailErrorCode.cannotReply)
            await app.mailRouteFailed(error)
        }
    }

    // MARK: The two taps

    /// The Send button: in `ready`, one draft then one send; in `draftFailed(.send)`, the draft call again; in
    /// `unsure` and `sendFailed`, the same draft and ticket again. Any other phase takes no tap.
    func send() async {
        switch phase {
        case .ready:
            guard hasText, thread != nil else { return }
            lock()
            phase = .drafting(.send)
            await makeDraft(.send)
        case .draftFailed(.send, _):
            phase = .drafting(.send)
            await makeDraft(.send)
        case .unsure(let draft), .sendFailed(let draft, _):
            phase = .sending(draft)
            await sendDraft(draft)
        default:
            return
        }
    }

    /// The Save as draft button: in `ready`, one draft; in `draftFailed(.save)`, the draft call again. Any other
    /// phase takes no tap.
    func save() async {
        switch phase {
        case .ready:
            guard hasText, thread != nil else { return }
            lock()
            phase = .drafting(.save)
            await makeDraft(.save)
        case .draftFailed(.save, _):
            phase = .drafting(.save)
            await makeDraft(.save)
        default:
            return
        }
    }

    // MARK: Steps (called only from the two taps)

    /// Freezes the text and toggle as they are on screen, and keeps this model for its card.
    private func lock() {
        locked = (storedBody, storedAll && !(thread?.others.isEmpty ?? true))
        if let buttonID { Self.kept[buttonID] = self }
    }

    /// One `mailDraft` with the locked text; for a send, one `mailSend` of that draft after it.
    private func makeDraft(_ intent: Intent) async {
        guard phase == .drafting(intent), let thread, let locked else { return }
        let draft: MailDraft
        do {
            draft = try await api.mailDraft(threadID: action.threadID, basis: thread.basis, body: locked.body,
                                            all: locked.all)
        } catch {
            let failure = Self.apiError(error)
            phase = Self.isRepeatableDraft(failure)
                ? .draftFailed(intent, failure.message)
                : .ended(failure.message, openGmail: failure.code == MailErrorCode.cannotReply)
            await app.mailRouteFailed(error)
            return
        }
        switch intent {
        case .save:
            phase = .saved
        case .send:
            phase = .sending(draft)
            await sendDraft(draft)
        }
    }

    /// One `mailSend` of a draft this model made. The only call of `mailSend` in the app.
    private func sendDraft(_ draft: MailDraft) async {
        guard phase == .sending(draft) else { return }
        do {
            try await api.mailSend(draftID: draft.draftID, ticket: draft.ticket)
        } catch {
            let failure = Self.apiError(error)
            if Self.noAnswer(failure) {
                phase = .unsure(draft)
            } else if Self.repeatCodes.contains(failure.code) {
                phase = .sendFailed(draft, failure.message)
            } else {
                phase = .ended(failure.message, openGmail: failure.code == MailErrorCode.cannotReply)
            }
            await app.mailRouteFailed(error)
            return
        }
        if let buttonID { MailSentStore.markSent(buttonID) }
        phase = .sent
    }

    // MARK: Errors

    private static func apiError(_ error: any Error) -> ACEAPIError {
        (error as? ACEAPIError) ?? ACEAPIError.network("Could not reach ACE.")
    }

    /// No usable answer came back: no HTTP answer at all, an answer that was not ACE's error form (a proxy's 5xx), or
    /// a success whose body did not decode. Whether the server acted is unknown.
    private static func noAnswer(_ error: ACEAPIError) -> Bool {
        error.status == 0 || error.code == "network" || error.code == "server_error" || error.code == "decoding"
    }

    /// A failed draft call is repeated for the three repeat codes and when no usable answer came back (at worst one
    /// stray draft stays in Gmail; nothing is sent).
    private static func isRepeatableDraft(_ error: ACEAPIError) -> Bool {
        repeatCodes.contains(error.code) || noAnswer(error)
    }
}
