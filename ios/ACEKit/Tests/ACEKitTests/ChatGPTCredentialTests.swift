import Foundation
import Testing
@testable import ACEKit

@Suite("ChatGPT credential")
struct ChatGPTCredentialTests {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    func credential(expiresIn: TimeInterval = 3600, earliest: Date? = nil) -> ChatGPTCredential {
        ChatGPTCredential(clientID: "oaiapp_abc", hostID: "urn:uuid:x", idToken: "id.tok.en", accessToken: "at1",
                          refreshToken: "rt1", scopes: ["openid", "chatgpt.tokens.use.direct"],
                          expiresAt: t0.addingTimeInterval(expiresIn), earliestRefreshAt: earliest,
                          email: "me@example.com", savedAt: t0)
    }

    @Test func codableRoundTrip() throws {
        let c = credential(earliest: t0.addingTimeInterval(1800))
        let back = try JSONDecoder().decode(ChatGPTCredential.self, from: JSONEncoder().encode(c))
        #expect(back == c)
        let bare = ChatGPTCredential(clientID: "c", hostID: "h", idToken: "i", accessToken: "a", refreshToken: "r",
                                     scopes: [], expiresAt: t0, savedAt: t0)
        #expect(try JSONDecoder().decode(ChatGPTCredential.self, from: JSONEncoder().encode(bare)) == bare)
    }

    @Test func needsRefreshFromFiveMinutesBeforeExpiry() {
        let c = credential()
        #expect(!c.needsRefresh(now: t0))
        #expect(!c.needsRefresh(now: t0.addingTimeInterval(3299)))
        #expect(c.needsRefresh(now: t0.addingTimeInterval(3300)))
        #expect(c.needsRefresh(now: t0.addingTimeInterval(3600)))
        #expect(c.needsRefresh(now: t0.addingTimeInterval(9000)))
    }

    @Test func neverRefreshesBeforeEarliestRefreshAt() {
        let c = credential(earliest: t0.addingTimeInterval(3500))
        #expect(!c.needsRefresh(now: t0.addingTimeInterval(3300)))
        #expect(!c.needsRefresh(now: t0.addingTimeInterval(3499)))
        #expect(c.needsRefresh(now: t0.addingTimeInterval(3500)))
    }

    @Test func earliestInThePastChangesNothing() {
        let c = credential(earliest: t0.addingTimeInterval(-10))
        #expect(!c.needsRefresh(now: t0.addingTimeInterval(3299)))
        #expect(c.needsRefresh(now: t0.addingTimeInterval(3300)))
    }

    @Test func terminalRefreshErrors() {
        for code in ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                     "refresh_token_invalidated", "refresh_token_reused"] {
            #expect(ChatGPTCredential.isTerminalRefreshError(code))
        }
        for code in ["invalid_client", "server_error", "temporarily_unavailable", "", "INVALID_GRANT"] {
            #expect(!ChatGPTCredential.isTerminalRefreshError(code))
        }
    }

    @Test func tokenResponseDecodes() throws {
        let json = #"{"access_token":"a","refresh_token":"r","id_token":"i","token_type":"Bearer","expires_in":3600,"scope":"openid chatgpt.tokens.use.direct","earliest_refresh_at":1800003000}"#
        let r = try ChatGPTTokenResponse.decode(Data(json.utf8))
        #expect(r.accessToken == "a" && r.refreshToken == "r" && r.idToken == "i")
        #expect(r.scopes == ["openid", "chatgpt.tokens.use.direct"])
        #expect(r.expiresIn == 3600)
        #expect(r.earliestRefreshAt == Date(timeIntervalSince1970: 1_800_003_000))
    }

    @Test func earliestRefreshAtReadsStringsAndIgnoresJunk() throws {
        func parse(_ field: String) throws -> Date? {
            try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","earliest_refresh_at":\#(field)}"#.utf8)).earliestRefreshAt
        }
        #expect(try parse(#""2027-01-15T08:00:00Z""#) != nil)
        #expect(try parse(#""2027-01-15T08:00:00.500Z""#) != nil)
        #expect(try parse(#""soon""#) == nil)
        #expect(try parse("true") == nil)
        #expect(try parse("null") == nil)
        #expect(try parse("[1]") == nil)
    }

    @Test func tokenResponseNeedsAnAccessToken() {
        #expect(throws: ChatGPTTokenError.missingField("access_token")) { try ChatGPTTokenResponse.decode(Data("{}".utf8)) }
        #expect(throws: ChatGPTTokenError.missingField("body")) { try ChatGPTTokenResponse.decode(Data("x".utf8)) }
    }

    @Test func missingExpiresInDefaultsToAnHour() throws {
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a"}"#.utf8))
        #expect(r.expiresIn == 3600)
        #expect(r.refreshToken == nil && r.idToken == nil && r.scopes == nil)
    }

    @Test func exchangeBuildsACredential() throws {
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","refresh_token":"r","id_token":"i","expires_in":3600,"scope":"openid chatgpt.tokens.use.direct"}"#.utf8))
        let c = try ChatGPTCredential(exchange: r, clientID: "oaiapp_abc", hostID: "h", email: "e@x.com", now: t0)
        #expect(c.accessToken == "a" && c.refreshToken == "r" && c.idToken == "i")
        #expect(c.expiresAt == t0.addingTimeInterval(3600))
        #expect(c.clientID == "oaiapp_abc" && c.hostID == "h" && c.email == "e@x.com" && c.savedAt == t0)
        #expect(c.planUseEnabled)
    }

    @Test func exchangeUsesFallbackScopesAndRequiresTokens() throws {
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","refresh_token":"r","id_token":"i"}"#.utf8))
        let c = try ChatGPTCredential(exchange: r, clientID: "c", hostID: "h", email: nil,
                                      fallbackScopes: ["chatgpt.tokens.use.direct"], now: t0)
        #expect(c.planUseEnabled)
        let noRefresh = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","id_token":"i"}"#.utf8))
        #expect(throws: ChatGPTTokenError.missingField("refresh_token")) {
            try ChatGPTCredential(exchange: noRefresh, clientID: "c", hostID: "h", email: nil, now: t0)
        }
        let noID = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","refresh_token":"r"}"#.utf8))
        #expect(throws: ChatGPTTokenError.missingField("id_token")) {
            try ChatGPTCredential(exchange: noID, clientID: "c", hostID: "h", email: nil, now: t0)
        }
    }

    @Test func planUseOffWithoutTheScope() {
        var c = credential()
        c.scopes = ["openid", "profile", "email", "offline_access", "resource.invoke"]
        #expect(!c.planUseEnabled)
    }

    @Test func refreshReplacesTokensAsOneValue() throws {
        let old = credential(earliest: t0.addingTimeInterval(100))
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"at2","refresh_token":"rt2","expires_in":3600,"earliest_refresh_at":1800004000}"#.utf8))
        let later = t0.addingTimeInterval(3400)
        let next = old.refreshed(with: r, now: later)
        #expect(next.accessToken == "at2")
        #expect(next.refreshToken == "rt2")
        #expect(next.expiresAt == later.addingTimeInterval(3600))
        #expect(next.earliestRefreshAt == Date(timeIntervalSince1970: 1_800_004_000))
        #expect(next.savedAt == later)
        #expect(next.clientID == old.clientID && next.hostID == old.hostID && next.email == old.email)
        #expect(old.refreshToken == "rt1")
    }

    @Test func refreshKeepsOldIdTokenScopesAndRefreshTokenWhenAbsent() throws {
        let old = credential()
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"at2","expires_in":60}"#.utf8))
        let next = old.refreshed(with: r, now: t0)
        #expect(next.idToken == "id.tok.en")
        #expect(next.scopes == old.scopes)
        #expect(next.refreshToken == "rt1")
        #expect(next.earliestRefreshAt == nil)
    }

    @Test func refreshTakesNewIdTokenAndScopesWhenSent() throws {
        let r = try ChatGPTTokenResponse.decode(Data(#"{"access_token":"a","id_token":"new.id.tok","scope":"openid"}"#.utf8))
        let next = credential().refreshed(with: r, now: t0)
        #expect(next.idToken == "new.id.tok")
        #expect(next.scopes == ["openid"])
        #expect(!next.planUseEnabled)
    }

    @Test func errorCodeReadsOnlyTheErrorObject() {
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"x"}}"#)
                == "subscription_sharing_usage_limit_exceeded")
        #expect(ChatGPTErrors.code(in: #"{"detail":"Direct routing is unavailable."}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"message":"x"}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":null}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":"invalid_grant"}"#) == nil)
        #expect(ChatGPTErrors.code(in: "<html>bad gateway</html>") == nil)
        #expect(ChatGPTErrors.code(in: "") == nil)
    }

    @Test func errorCodeMustLookLikeACode() {
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"Has Space"}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"UPPER"}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":""}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"\#(String(repeating: "a", count: 81))"}}"#) == nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"\#(String(repeating: "a", count: 80))"}}"#) != nil)
        #expect(ChatGPTErrors.code(in: #"{"error":{"code":"a_1"}}"#) == "a_1")
    }

    @Test func oauthCodeReadsStringErrors() {
        #expect(ChatGPTErrors.oauthCode(in: #"{"error":"invalid_grant","error_description":"x"}"#) == "invalid_grant")
        #expect(ChatGPTErrors.oauthCode(in: #"{"error":{"code":"token_expired"}}"#) == "token_expired")
        #expect(ChatGPTErrors.oauthCode(in: #"{"detail":"x"}"#) == nil)
        #expect(ChatGPTErrors.oauthCode(in: "nope") == nil)
    }

    @Test func modelsDecode() throws {
        let json = #"{"models":[{"slug":"gpt-6.2-sol","display_name":"GPT 6.2 Sol","visibility":"list"},{"slug":"old","display_name":"Old","visibility":"hide"},{"display_name":"No slug"},{"slug":"bare"}]}"#
        let all = try ChatGPTModels.decode(Data(json.utf8))
        #expect(all.map(\.slug) == ["gpt-6.2-sol", "old", "bare"])
        #expect(all[0].displayName == "GPT 6.2 Sol")
        #expect(all[2].displayName == "bare")
        #expect(all[2].visibility == nil)
        #expect(ChatGPTModels.pickable(all).map(\.slug) == ["gpt-6.2-sol"])
    }

    @Test func modelsDecodeNeedsTheModelsArray() throws {
        #expect(throws: ChatGPTTokenError.missingField("models")) { try ChatGPTModels.decode(Data(#"{"data":[]}"#.utf8)) }
        #expect(throws: ChatGPTTokenError.missingField("models")) { try ChatGPTModels.decode(Data("[]".utf8)) }
        #expect(throws: ChatGPTTokenError.missingField("models")) { try ChatGPTModels.decode(Data("x".utf8)) }
        #expect(try ChatGPTModels.decode(Data(#"{"models":[]}"#.utf8)).isEmpty)
    }

    @Test func pickableDropsSlugsTheServerWouldRefuse() {
        let list = ["gpt-6.2-sol", "Bad Slug", "-lead", "UPPER", "a", String(repeating: "a", count: 64), String(repeating: "a", count: 65)]
            .map { ChatGPTModel(slug: $0, displayName: $0, visibility: "list") }
        #expect(ChatGPTModels.pickable(list).map(\.slug) == ["gpt-6.2-sol", "a", String(repeating: "a", count: 64)])
    }
}
