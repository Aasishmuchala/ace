import Foundation
import Testing
@testable import ACEKit

@Suite("ChatGPT links")
struct ChatGPTLinksTests {
    let config = ChatGPTConfig.production

    func query(_ url: URL) -> [(String, String)] {
        let q = url.absoluteString.split(separator: "?", maxSplits: 1)[1]
        return q.split(separator: "&").map { part in
            let kv = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            return (String(kv[0]), String(kv[1]))
        }
    }

    func names(_ url: URL) -> [String] { query(url).map(\.0) }

    func link(clientID: String? = "oaiapp_abc", idTokenHint: String? = nil, loginHint: String? = nil,
              promptConsent: Bool = false) -> URL {
        ChatGPTLinks.authorize(config: config, clientID: clientID, hostID: "urn:uuid:11111111-2222-4333-8444-555555555555",
                               port: 1455, state: "st", nonce: "no", challenge: "ch", idTokenHint: idTokenHint,
                               loginHint: loginHint, promptConsent: promptConsent)
    }

    @Test func productionAddresses() {
        #expect(config.authBase.absoluteString == "https://auth.openai.com")
        #expect(config.apiBase.absoluteString == "https://api.openai.com")
        #expect(config.authorizeURL.absoluteString == "https://auth.openai.com/api/accounts/authorize")
        #expect(config.tokenURL.absoluteString == "https://auth.openai.com/api/accounts/oauth/token")
        #expect(config.revokeURL.absoluteString == "https://auth.openai.com/api/accounts/oauth/revoke")
        #expect(config.jwksURL.absoluteString == "https://auth.openai.com/.well-known/jwks.json")
        #expect(config.responsesURL.absoluteString == "https://api.openai.com/v1/responses")
        #expect(config.modelsURL.absoluteString == "https://api.openai.com/v1/models")
        #expect(config.issuer == "https://auth.openai.com")
    }

    @Test func trailingSlashOnBaseIsIgnored() {
        let c = ChatGPTConfig(authBase: URL(string: "http://127.0.0.1:4391/")!, apiBase: URL(string: "http://127.0.0.1:4391/")!)
        #expect(c.tokenURL.absoluteString == "http://127.0.0.1:4391/api/accounts/oauth/token")
        #expect(c.issuer == "http://127.0.0.1:4391")
        #expect(c.modelsURL.absoluteString == "http://127.0.0.1:4391/v1/models")
    }

    @Test func pkceMatchesTheRFCVector() {
        let bytes = Data([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186,
                          22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121])
        let verifier = PKCE.verifier(from: bytes)
        #expect(verifier == "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        #expect(PKCE.challenge(for: verifier) == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test func verifierHasNoPaddingOrUnsafeCharacters() {
        for count in [1, 2, 3, 31, 32, 33] {
            let v = PKCE.verifier(from: Data((0..<count).map { UInt8(truncatingIfNeeded: $0 &* 37 &+ 250) }))
            #expect(!v.contains("=") && !v.contains("+") && !v.contains("/"))
        }
        #expect(PKCE.verifier(from: Data(repeating: 0xFB, count: 32)).count == 43)
    }

    @Test func encodeKeepsOnlyUnreserved() {
        #expect(ChatGPTLinks.encode("AZaz09-._~") == "AZaz09-._~")
        #expect(ChatGPTLinks.encode("a b") == "a%20b")
        #expect(ChatGPTLinks.encode("a+b&c=d/e:f?g#h") == "a%2Bb%26c%3Dd%2Fe%3Af%3Fg%23h")
        #expect(ChatGPTLinks.encode("%") == "%25")
    }

    @Test func encodeUsesUpperCaseHexAndUTF8() {
        #expect(ChatGPTLinks.encode("é") == "%C3%A9")
        #expect(ChatGPTLinks.encode("€") == "%E2%82%AC")
        #expect(ChatGPTLinks.encode("😀") == "%F0%9F%98%80")
        #expect(ChatGPTLinks.encode("") == "")
        #expect(ChatGPTLinks.encode("\n") == "%0A")
    }

    @Test func firstSignInLinkOrderAndValues() {
        let url = link(clientID: nil)
        #expect(names(url) == ["client_id", "agent_name_hint", "ext_agent_host_id", "response_type", "redirect_uri",
                               "scope", "resource", "state", "nonce", "code_challenge_method", "code_challenge"])
        #expect(url.absoluteString.hasPrefix("https://auth.openai.com/api/accounts/authorize?client_id=dynamic_agent_client&agent_name_hint=ACE&ext_agent_host_id=urn%3Auuid%3A11111111-2222-4333-8444-555555555555&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&scope=openid%20profile%20email%20offline_access%20resource.invoke%20chatgpt.tokens.use.direct&resource=https%3A%2F%2Fapi.openai.com%2Fv1&state=st&nonce=no&code_challenge_method=S256&code_challenge=ch"))
    }

    @Test func laterSignInHasIssuedIdAndNoAgentName() {
        let url = link()
        #expect(names(url) == ["client_id", "ext_agent_host_id", "response_type", "redirect_uri", "scope", "resource",
                               "state", "nonce", "code_challenge_method", "code_challenge"])
        #expect(query(url)[0].1 == "oaiapp_abc")
        #expect(!url.absoluteString.contains("agent_name_hint"))
        #expect(!url.absoluteString.contains("dynamic_agent_client"))
    }

    @Test func hintsAppearOnlyWhenGivenAndInOrder() {
        let both = link(idTokenHint: "a.b.c", loginHint: "me@example.com")
        #expect(names(both) == ["client_id", "ext_agent_host_id", "id_token_hint", "login_hint", "response_type",
                                "redirect_uri", "scope", "resource", "state", "nonce", "code_challenge_method",
                                "code_challenge"])
        #expect(query(both)[3].1 == "me%40example.com")
        #expect(!names(link(loginHint: "x")).contains("id_token_hint"))
        #expect(!names(link(idTokenHint: "x")).contains("login_hint"))
    }

    @Test func reconsentLinkAddsPromptAfterLoginHint() {
        let url = link(idTokenHint: "a.b.c", loginHint: "me@example.com", promptConsent: true)
        let n = names(url)
        #expect(n.firstIndex(of: "prompt") == n.firstIndex(of: "login_hint")! + 1)
        #expect(n[n.firstIndex(of: "prompt")! + 1] == "response_type")
        #expect(query(url).first { $0.0 == "prompt" }?.1 == "consent")
        #expect(!names(link()).contains("prompt"))
        #expect(names(link(promptConsent: true)).contains("prompt"))
    }

    @Test func redirectUsesLoopbackAddressAndPort() {
        #expect(ChatGPTLinks.redirectURI(port: 51234) == "http://127.0.0.1:51234/auth/callback")
        #expect(link().absoluteString.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback"))
        #expect(!link().absoluteString.contains("localhost"))
    }

    @Test func linkOnStandInBase() {
        let c = ChatGPTConfig(authBase: URL(string: "http://127.0.0.1:4391")!, apiBase: URL(string: "http://127.0.0.1:4391")!)
        let url = ChatGPTLinks.authorize(config: c, clientID: nil, hostID: "h", port: 1, state: "s", nonce: "n", challenge: "c")
        #expect(url.absoluteString.hasPrefix("http://127.0.0.1:4391/api/accounts/authorize?client_id=dynamic_agent_client"))
    }

    @Test func specialCharactersInValuesAreEncoded() {
        let url = ChatGPTLinks.authorize(config: config, clientID: "a b", hostID: "h&x", port: 1, state: "s=1", nonce: "é", challenge: "c")
        let q = query(url)
        #expect(q[0].1 == "a%20b")
        #expect(q.first { $0.0 == "ext_agent_host_id" }?.1 == "h%26x")
        #expect(q.first { $0.0 == "state" }?.1 == "s%3D1")
        #expect(q.first { $0.0 == "nonce" }?.1 == "%C3%A9")
    }

    @Test func exchangeBodyFieldOrder() {
        let body = ChatGPTLinks.exchangeBody(clientID: "oaiapp_abc", code: "co de", verifier: "ver", port: 1455)
        #expect(body == "grant_type=authorization_code&client_id=oaiapp_abc&code=co%20de&code_verifier=ver&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&resource=https%3A%2F%2Fapi.openai.com%2Fv1")
    }

    @Test func refreshBodyHasNoScope() {
        let body = ChatGPTLinks.refreshBody(clientID: "oaiapp_abc", refreshToken: "rt+1/=")
        #expect(body == "grant_type=refresh_token&client_id=oaiapp_abc&refresh_token=rt%2B1%2F%3D&resource=https%3A%2F%2Fapi.openai.com%2Fv1")
        #expect(!body.contains("scope"))
        #expect(!body.contains("dynamic_agent_client"))
    }

    @Test func revokeBody() {
        #expect(ChatGPTLinks.revokeBody(clientID: "oaiapp_abc", refreshToken: "rt 1")
                == "token=rt%201&token_type_hint=refresh_token&client_id=oaiapp_abc")
    }

    @Test func scopeAndResourceConstants() {
        #expect(ChatGPTLinks.scope == "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct")
        #expect(ChatGPTLinks.resource == "https://api.openai.com/v1")
    }
}

@Suite("ChatGPT callback")
struct ChatGPTCallbackTests {
    func parse(_ target: String, state: String = "st") -> ChatGPTCallback {
        ChatGPTCallback.parse(target: target, expectedState: state)
    }

    @Test func newRegistrationCallback() {
        let r = parse("/auth/callback?code=abc&scope=chatgpt.tokens.use.direct+email+offline_access+openid+profile+resource.invoke&state=st&client_id=oaiapp_1")
        #expect(r == .code("abc", clientID: "oaiapp_1",
                           scopes: ["chatgpt.tokens.use.direct", "email", "offline_access", "openid", "profile", "resource.invoke"]))
    }

    @Test func reauthorizationMayOmitClientID() {
        #expect(parse("/auth/callback?code=abc&state=st") == .code("abc", clientID: nil, scopes: []))
    }

    @Test func scopesSplitOnSpacesAndPluses() {
        #expect(parse("/auth/callback?code=c&state=st&scope=a%20b+c")
                == .code("c", clientID: nil, scopes: ["a", "b", "c"]))
        #expect(parse("/auth/callback?code=c&state=st&scope=a%2Bb")
                == .code("c", clientID: nil, scopes: ["a", "b"]))
    }

    @Test func valuesArePercentDecoded() {
        #expect(parse("/auth/callback?code=a%2Fb%3D&state=st") == .code("a/b=", clientID: nil, scopes: []))
        #expect(parse("/auth/callback?code=%C3%A9&state=st") == .code("é", clientID: nil, scopes: []))
        #expect(parse("/auth/callback?state=s%20t&code=c", state: "s t") == .code("c", clientID: nil, scopes: []))
    }

    @Test func pathMustBeExact() {
        #expect(parse("/callback?code=c&state=st") == .wrongPath)
        #expect(parse("/auth/callback/?code=c&state=st") == .wrongPath)
        #expect(parse("/Auth/Callback?code=c&state=st") == .wrongPath)
        #expect(parse("/auth/callback2?code=c&state=st") == .wrongPath)
        #expect(parse("/favicon.ico") == .wrongPath)
        #expect(parse("/") == .wrongPath)
        #expect(parse("") == .wrongPath)
    }

    @Test func pathWithoutQueryIsMalformedOrMismatch() {
        #expect(parse("/auth/callback") == .stateMismatch)
    }

    @Test func stateIsComparedFirst() {
        #expect(parse("/auth/callback?code=c&state=other") == .stateMismatch)
        #expect(parse("/auth/callback?code=c") == .stateMismatch)
        #expect(parse("/auth/callback?error=access_denied&state=other") == .stateMismatch)
        #expect(parse("/auth/callback?error=access_denied") == .stateMismatch)
        #expect(parse("/auth/callback?code=c&state=") == .stateMismatch)
        #expect(parse("/auth/callback?code=c&state=ST") == .stateMismatch)
    }

    @Test func declinedWithRightState() {
        #expect(parse("/auth/callback?error=access_denied&state=st") == .denied)
        #expect(parse("/auth/callback?error=access_denied&error_description=No&state=st") == .denied)
    }

    @Test func otherErrorsAreMalformed() {
        #expect(parse("/auth/callback?error=server_error&state=st") == .malformed)
        #expect(parse("/auth/callback?error=access_denied&code=c&state=st") == .denied)
    }

    @Test func missingOrEmptyCodeIsMalformed() {
        #expect(parse("/auth/callback?state=st") == .malformed)
        #expect(parse("/auth/callback?code=&state=st") == .malformed)
    }

    @Test func badEscapesAreMalformed() {
        #expect(parse("/auth/callback?code=%zz&state=st") == .malformed)
        #expect(parse("/auth/callback?code=%&state=st") == .malformed)
        #expect(parse("/auth/callback?code=%FF&state=st") == .malformed)
    }

    @Test func fullAddressAndFragmentAreHandled() {
        #expect(parse("http://127.0.0.1:1455/auth/callback?code=c&state=st") == .code("c", clientID: nil, scopes: []))
        #expect(parse("http://127.0.0.1:1455/callback?code=c&state=st") == .wrongPath)
        #expect(parse("/auth/callback?code=c&state=st#frag") == .code("c", clientID: nil, scopes: []))
    }

    @Test func firstValueWinsOnDuplicates() {
        #expect(parse("/auth/callback?code=one&code=two&state=st") == .code("one", clientID: nil, scopes: []))
        #expect(parse("/auth/callback?state=st&state=x&code=c") == .code("c", clientID: nil, scopes: []))
    }

    @Test func emptyIssuedClientIDIsNil() {
        #expect(parse("/auth/callback?code=c&state=st&client_id=") == .code("c", clientID: nil, scopes: []))
    }

    @Test func planScopeOnlyWithTheExactScope() {
        #expect(ChatGPTCallback.hasPlanScope(["openid", "chatgpt.tokens.use.direct"]))
        #expect(!ChatGPTCallback.hasPlanScope(["openid", "profile", "email", "offline_access", "resource.invoke"]))
        #expect(!ChatGPTCallback.hasPlanScope([]))
        #expect(!ChatGPTCallback.hasPlanScope(["chatgpt.tokens.use.direct.extra"]))
        #expect(!ChatGPTCallback.hasPlanScope(["chatgpt.tokens.use"]))
    }
}
