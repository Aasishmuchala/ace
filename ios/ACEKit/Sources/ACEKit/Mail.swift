import Foundation

// Gmail replies (contract 4.21): the card's action, and the wire types of the three mail routes. The phone shows
// `to` and `others` in the reply sheet and stores none of it. The Gmail access token travels only as LiveAPI's mail
// header on the six paths `LiveAPI.mailTokenPaths` lists (4.18); nothing here holds it.

/// What a "Review reply" button carries: `{type:"mail_reply", thread_id, to_name, subject, body, others, send}`. It
/// holds no address; the server works out the recipient again from the thread when the draft is made.
public struct MailReplyAction: Sendable, Hashable, Codable {
    public var threadID: String
    /// The recipient's display name (1 to 40).
    public var toName: String
    public var subject: String
    /// The reply the model wrote (1 to 2000); he can change it in the sheet.
    public var body: String
    /// How many more people a reply-to-all would reach (0 to 50).
    public var others: Int
    /// False when the server has sending off (`ACE_MAIL_SEND=off`): the sheet offers only "Save as draft".
    public var send: Bool

    public init(threadID: String, toName: String, subject: String, body: String, others: Int, send: Bool) {
        self.threadID = threadID
        self.toName = toName
        self.subject = subject
        self.body = body
        self.others = others
        self.send = send
    }

    enum CodingKeys: String, CodingKey {
        case subject, body, others, send
        case threadID = "thread_id"
        case toName = "to_name"
    }
}

/// `POST /api/mail/thread` answer: who the reply goes to, for his eyes. `basis` is the Gmail id of the message the
/// reply answers; the draft call sends it back so a thread that moved on is refused (`mail_moved`).
public struct MailThread: Sendable, Hashable, Codable {
    public var basis: String
    /// "Name <address>" or the bare address.
    public var to: String
    /// The people a reply-to-all adds, at most 50.
    public var others: [String]
    public var subject: String

    public init(basis: String, to: String, others: [String], subject: String) {
        self.basis = basis
        self.to = to
        self.others = others
        self.subject = subject
    }
}

/// `POST /api/mail/draft` answer: the Gmail draft and the server's ticket that lets ACE send exactly that draft.
public struct MailDraft: Sendable, Hashable, Codable {
    public var draftID: String
    /// `v1.{issued_ms}.{mac}`, good for 10 minutes.
    public var ticket: String

    public init(draftID: String, ticket: String) {
        self.draftID = draftID
        self.ticket = ticket
    }

    enum CodingKeys: String, CodingKey {
        case ticket
        case draftID = "draft_id"
    }
}

/// `POST /api/mail/thread` body.
struct MailThreadBody: Encodable {
    var threadID: String
    enum CodingKeys: String, CodingKey { case threadID = "thread_id" }
}

/// `POST /api/mail/draft` body.
struct MailDraftBody: Encodable {
    var threadID: String
    var basis: String
    var body: String
    var all: Bool
    enum CodingKeys: String, CodingKey {
        case basis, body, all
        case threadID = "thread_id"
    }
}

/// `POST /api/mail/send` body.
struct MailSendBody: Encodable {
    var draftID: String
    var ticket: String
    enum CodingKeys: String, CodingKey {
        case ticket
        case draftID = "draft_id"
    }
}

/// The mail error codes of contract 4.18 the app tells apart. Every other code (and every one of these but
/// `mail_auth`) is shown as the server's sentence and changes nothing else.
public enum MailErrorCode {
    /// Gmail refused the lent token: the only code that leads to a refresh or a prompt to connect again.
    public static let auth = "mail_auth"
    public static let notConnected = "mail_not_connected"
    public static let scope = "mail_scope"
    public static let apiOff = "mail_api_off"
    public static let blocked = "mail_blocked"
    public static let busy = "mail_busy"
    public static let unreachable = "mail_unreachable"
    public static let gone = "mail_gone"
    public static let moved = "mail_moved"
    public static let noRecipient = "mail_no_recipient"
    public static let cannotReply = "mail_cannot_reply"
    public static let sendOff = "mail_send_off"
}

extension ACEAPIError {
    /// True only for `mail_auth` (Gmail refused the lent token).
    public var isMailAuth: Bool { code == MailErrorCode.auth }
}

extension AssistantResponse {
    /// True when a Gmail call in the turn was refused with `mail_auth` (`mail_error: "auth"`, contract 4.20).
    public var mailTokenRefused: Bool { mailError == "auth" }
}
