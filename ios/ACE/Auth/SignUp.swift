import Foundation
import Supabase

/// What a sign-up answered: a session at once (the project confirms mail automatically), or a mail to confirm first.
enum SignUpOutcome: Sendable, Hashable {
    case signedIn
    case confirmEmail
}

/// Why a sign-up failed, in the four cases the sign-in screen tells apart.
enum SignUpError: Error, Sendable, Hashable {
    /// The database refused a second account (T42's trigger: the server answers 500 "Database error saving new user"),
    /// or sign-ups are switched off.
    case alreadyOwned
    case weakPassword
    /// 429: too many sign-ups or mails in a short time.
    case tooMany
    case other

    /// The sentence shown under the form (`signin.error`).
    var sentence: String {
        switch self {
        case .alreadyOwned: "ACE already has its owner. Sign in instead."
        case .tooMany: "Too many tries. Wait a minute."
        case .weakPassword: "Use at least 10 characters."
        case .other: "That did not work. Check the email and try again."
        }
    }

    /// Sorts the auth library's error. Reads only the status, the error code and the server's message; the request
    /// (and so the password) is never looked at.
    init(_ error: any Error) {
        if let known = error as? SignUpError {
            self = known
            return
        }
        guard let auth = error as? AuthError else {
            self = .other
            return
        }
        switch auth {
        case .weakPassword:
            self = .weakPassword
        case .api(let message, let code, _, let response):
            if response.statusCode == 500 || message.contains("Database error") || code == .signupDisabled {
                self = .alreadyOwned
            } else if response.statusCode == 429 || code == .overRequestRateLimit
                || code == .overEmailSendRateLimit {
                self = .tooMany
            } else if code == .weakPassword {
                self = .weakPassword
            } else {
                self = .other
            }
        default:
            self = .other
        }
    }
}
