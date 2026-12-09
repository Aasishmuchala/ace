# ACE for iPhone

A thin SwiftUI app: it draws what the server returns and sends button presses back. All copy and rules live on
the server (`docs/CONTRACT.md`). iOS 26.0 and later, iPhone only, portrait, dark only. Swift 6 language mode.

## Layout

```
ios/
  project.yml            XcodeGen spec (the .xcodeproj is generated, not tracked)
  SIMULATOR.txt          the simulator scripts use (iPhone 17e: 390 x 844 pt, the design's size)
  Config/                Shared / Debug / Release xcconfig; optional untracked Local.xcconfig (DEVELOPMENT_TEAM)
  ACE/
    App/                 ACEApp, RootView, ShellView, AppModel, LaunchOptions + AppConfig, Protocols, Assets
    Design/              Colors (ACEColor), Typography (ACEFont, TextStyle, ACEType), Metrics, TypeSpecimen
    Components/          ScreenScaffold, ACEHeader, BottomNav, GlowBackground, buttons, CardContainer,
                         labels, ComposerBar + MicCircle, glyphs
    Screens/<Name>/      one folder per screen (Brief, Thread, Today, People)
    Auth/ Settings/ Voice/ Calendar/   factory files later tasks replace
    Resources/Fonts/     Newsreader, Manrope, Inter (variable, OFL) with licences
    Intents/             AppHooks (snapshot, share inbox), Siri phrases (ACEShortcuts), AskACEIntent (shared)
    Info.plist, ACE*.entitlements (four: push and App Group, picked by ACE_PUSH and ACE_APP_GROUP)
  ACEWidgets/            widget extension: "Today's three" and the Control Center control "Talk to ACE"
  ACEShare/              share extension: Share to ACE (writes inbox.jsonl in the App Group)
  ACEKit/                Swift package: models, ACEAPI, FixtureAPI, LiveAPI, ActionRunner (+ tests)
  ACEUITests/            UI tests (one file per screen task)
```

The project's sources are whole folders, so a new Swift file under `ACE/` or `ACEUITests/` is picked up by
running `xcodegen generate` again. The contract fixtures are bundled from `../contract/fixtures` as a folder
reference (`fixtures/` in the app), so a new `state.<name>.json` there is bundled without editing anything.

## Build folder and simulator

Every build uses the repo's own `ios/DerivedData` (ignored by git), never Xcode's shared folder, so copies of the
repo can build side by side. Scripts take the simulator name from the environment variable `ACE_SIM` when it is
set, and from `ios/SIMULATOR.txt` otherwise.

```sh
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
cd ~/Desktop/ace/ios
SIM="${ACE_SIM:-$(cat SIMULATOR.txt)}"

# Build
xcodegen generate
xcodebuild -project ACE.xcodeproj -scheme ACE -destination "platform=iOS Simulator,name=$SIM" \
  -derivedDataPath DerivedData build

# One UI test class (or several -only-testing flags)
xcodebuild test -project ACE.xcodeproj -scheme ACE -destination "platform=iOS Simulator,name=$SIM" \
  -derivedDataPath DerivedData -only-testing:ACEUITests/ShellTests

# Package tests (copy the fixtures first)
cd ~/Desktop/ace && scripts/sync-fixtures.sh && swift test --package-path ios/ACEKit

# Screenshot: builds, installs, launches on fixtures, waits for the drawn screen, writes ios/screenshots/<screen>.png
scripts/shots.sh today                 # brief | thread | today | people | specimen
scripts/shots.sh brief empty           # another fixture: ios/screenshots/brief.empty.png
ACE_SKIP_BUILD=1 scripts/shots.sh people   # reuse the last build
ACE_LIVE_URL=http://localhost:4127 scripts/shots.sh brief   # against scripts/dev.sh: ios/screenshots/brief.live.png

# Demo: local server (if not running), build, simulator window, ACE on the sample day against the server
scripts/demo.sh                        # ACE_PORT (default 4127), ACE_SIM, ACE_NOW (default the sample day's 08:00)

# The live-local UI test (skipped when no server answers)
TEST_RUNNER_ACE_LIVE_URL=http://localhost:4127 xcodebuild test ... -only-testing:ACEUITests/LiveLocalTests
```

`ACEKit/Tests/ACEKitTests/Fixtures/*.json` are generated copies (`scripts/sync-fixtures.sh`), ignored by git.

Server address: simulator Debug builds use `http://localhost:4127` (`scripts/dev.sh`) and get an ATS exception
for local networking (added to the built Info.plist by a build phase); device and Release builds use
`ACE_BASE_URL_PROD` from `Config/Shared.xcconfig`. In xcconfig files write URLs as `https:/$()/host`.

## For screen builders

Each screen task replaces exactly one placeholder file (`Screens/<Name>/<Name>Screen.swift`) and adds its own
files in that folder. Use only what is in `App/`, `Design/`, `Components/` and `ACEKit`; never put something
another screen needs in your folder, and do not edit shared files (add a variant in your own folder instead).

### The screen frame

```swift
struct TodayScreen: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        ScreenScaffold(.today, headerLabel: model.state?.header.dateLabel ?? "") {
            // your content: fills the space between header and nav, top-aligned
        }
    }
}
```

`ScreenScaffold` draws the screen's radial glow, the padding (26 top below the status bar, 22 sides, 18 from the
screen's bottom edge as in the design frame, the nav reaching into the home-indicator inset), `ACEHeader` and
`BottomNav` (10 below your content). The Brief composer is your
content's last element. Thread passes `.thread` and `header.timeLabel`.

### AppModel (`@Environment(AppModel.self)`, `@MainActor @Observable`)

| Member | Use |
|---|---|
| `state: ACEState?` | the last state; nil until the first load (draw the layout with dim placeholders, no spinner) |
| `messages: [Message]`, `hasMoreMessages` | the thread, oldest first, including local sending or failed bubbles |
| `isLoading`, `isLoadingMessages`, `hasLoaded`, `lastError: ACEAPIError?` | flags |
| `load() async` | calendar sync, state, newest messages; use for pull to refresh (`.refreshable { await model.load() }`) |
| `loadMessages() async`, `loadOlderMessages() async` | newest page; the page before the oldest shown |
| `run(_ button: ACEButton) async -> Bool` | every server button. Ops apply the returned state; `complete`/`reopen` flip the Today row and `decide` removes the Brief row at once and revert on failure; `reply` opens Thread and sends the text; `navigate` switches screens; `open_url` opens only `https://wa.me/...`, then runs `then` |
| `runOp(_ op: String, _ args: [String: JSONValue]) async -> Bool` | an op from a control that is not a server button (Today's tick: `runOp("complete", ["item_id": .string(id)])`, Day changed's keep) |
| `busyButtonIDs: Set<String>` | buttons in flight (`ActionButton` disables itself) |
| `send(_ text: String) async -> Bool` | his words: bubble at once, "Filed." reply appended when it arrives |
| `pendingMessageIDs`, `isAwaitingReply`, `failedMessageIDs`, `retry(messageID:) async` | the pulsing "ACE" label; "Not sent. Tap to retry." |
| `screen`, `activeTab`, `navigate(to: ScreenName)`, `openThread()` | `.brief`, `.today`, `.people`, `.thread`; Thread shows Brief active |
| `isSettingsPresented`, `openSettings()` | the wordmark's sheet (`makeSettingsView()`) |
| `voiceEngine: any VoiceEngine` | `isAvailable`, `start() -> AsyncStream<VoiceEvent>` (`.partial`, `.level`, `.final`), `stop()`; unavailable until T22, so the mic opens the keyboard |
| `api: any ACEAPI`, `apply(_ state:)` | direct calls (settings, desk) and handing their state back |
| `isFixture` | running on bundled fixtures |

`VoiceEngine`, `VoiceEvent`, `SessionStore`, `CalendarSource` and the notifications `ACEDidLoadState` and
`ACENeedsReload` (`.aceDidLoadState`, `.aceNeedsReload`) are in `App/Protocols.swift`. T10 uses this
`VoiceEngine` rather than defining its own.

### Models (ACEKit)

`ACEState` (`header`, `brief`, `todayScreen: TodayPage`, `peopleScreen: PeoplePage`, `laterCount`, `profile`),
`Brief` (`day: DayCard`, `choices: [ChoiceRow]`, `close: CloseCard?`, `rows: [BriefRow]`, `desk: DeskCard?`),
`TodayItem`, `PersonCard` (`owesYou`/`youOwe: [PersonCard.Entry]`, `chaseButton`), `Message` (`blocks: [Block]`:
`.text`, `.headline`, `.rows`, `.buttons`, `.source`), `ACEButton` (`style`, `icon`, `action: ACEAction`),
`ScreenName`, `AccentText.runs(_:)` for `==word==`. Properties are camelCase of the JSON keys. The view names
`TodayScreen`/`PeopleScreen` belong to the screens, so the models are `TodayPage`/`PeoplePage`; name your own
views `…View` (e.g. `DayCardView`) to avoid clashing with model names.

### Tokens and components

- Colours `ACEColor`: `ground` #141413, `card` #1A1918, `line` #30302E, `ivory` #FAF9F5, `secondary` #B0AEA5,
  `muted` #9C9A92, `dim` #87867F, `accent` #D97757, `outline` #73726C, `busy` #3D3D3A, `lineText` #DEDCD1,
  `assistantText` #E8E6DC, `avatarRing` #4D4C48, `doneLine` #262624, `cardShadow`, `accentGlow(alpha)`.
- Type: `.textStyle(ACEType.x)` applies font, tracking (em × size), CSS line-height and capitals. Styles:
  `wordmark`, `label`, `nav`, `labelWide`, `labelNarrow`, `assistantMark`, `tick`, `count` (Newsreader 104/300,
  lining), `countCaption`, `headline`, `title` (42/350), `rowNumber`, `tileCount`, `banner`, `rowTitle`, `figure`,
  `personName`, `personCount`, `initialLarge`, `initialSmall`, `body`, `message`, `listRow`, `composer`, `line`,
  `button`, `buttonPrimary`, `detail`, `caption`. Ad hoc: `ACEFont.newsreader(size, weight:, lining:)`,
  `ACEFont.manrope(size, weight:)`, `ACEFont.inter(size, weight:)`. Weights go through the variable `wght` axis and
  `opsz` follows the size, so 350 is a real 350 (`scripts/shots.sh specimen` shows the proof).
- Metrics `ACEMetrics`: `cardRadius` 12, `buttonRadius` 8, `tapTarget` 44, `cardPadding` 16, screen padding.
- `ActionButton(button:width:iconSize:iconOnlyLabel:disabled:onFinish:)` with `width: .fill | .fixed(52) | .hug`;
  `ActionButtonRow`; an empty label with the send icon draws the 44 × 44 ivory square (People, `iconSize: 18`).
  `ACEButtonStyle(kind:height:sidePadding:)` for local buttons: it pads the label 0 14 (an outline button's border
  comes on top), so `Button("Keep")` hugs its word; pass `sidePadding: 0` for a label that fills or a fixed width.
- `CardContainer(padding:fill:border:shadow:)` (pass the design's padding: the 1 pt border is added outside it, as
  the design's content-box cards do), `CardDivider`, `SmallLabel`, `LabelWithDetail` ("Decide · 3 days"),
  `SplitLine` (accent part then the rest), `AccentTextView` (`==word==`), `ComposerBar { model.openThread() }`,
  `MicCircle`, `SendGlyph` / `MicGlyph` / `TickGlyph` (`.glyph(size:lineWidth:)`), `GlowBackground`.

### Accessibility identifiers

- Header wordmark: `header.wordmark` (label "ACE"; opens settings). Header right label: `header.label`.
- Nav: `nav.brief`, `nav.today`, `nav.people` (labels "Brief", "Today", "People"; the active one is selected).
- Each screen: `screen.brief`, `screen.thread`, `screen.today`, `screen.people` (a container, set by
  `ScreenScaffold`). Do not put `.accessibilityIdentifier` on a plain container: SwiftUI copies it onto every
  child and hides their identifiers; add `.accessibilityElement(children: .contain)` first.
- Server buttons: `button.<button id>` (e.g. `button.decide:yes:item-hire-editor`), label = the button label.
- Brief composer: `composer`. Settings placeholder version: `settings.version`.

### UI tests in fixture mode

```swift
@MainActor
final class TodayTests: XCTestCase {
    func testTick() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "today"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.today"].waitForExistence(timeout: 10))
    }
}
```

Launch arguments (all Debug-only). A Release build reads no launch argument: `LaunchOptions.current` is built from
an empty list there, and every other switch below is read inside `#if DEBUG` code (or a file that is left out of
Release), so none of them can point a Release build at another server, lend it a token or reset anything. Only the
names of the fixture switches read through `LaunchOptions` stay in the Release binary as text, and the only
dash-prefixed one there is `-ACEFixtureDelay` (STAGE8 build-log note 23); none is acted on.

| Switch | What it does |
|---|---|
| `-ACEFixture <name>` | No network: serves the bundled `state.<name>.json` with its messages (`messages.design.json` unless `messages.<name>.json` exists); dev session. |
| `-ACEFixtureFail <op,op,...>` | In fixture mode those ops fail with `server_error` (also `send`, `mail_thread`, `mail_draft`, `mail_send`), to test revert and retry. |
| `-ACEFixtureDelay <seconds>` | In fixture mode every call waits this long (the first load too). |
| `-ACEScreen brief\|thread\|today\|people` | The screen shown first. |
| `-ACEBaseURL <url>` | Live mode against this server (the local `scripts/dev.sh` one in tests). |
| `-ACENow <ISO>` | Sent as `x-ace-now` (the local memory server only; production ignores it). |
| `-ACENoCalendar` | No calendar source, so the simulator's empty calendar does not replace the sample day's meetings. |
| `-ACECalendarSeed HH:MM-HH:MM` | Puts one event "ACE seed" today in the simulator's calendar before the first upload. |
| `-ACESpecimen` | Shows the type and token proof sheet instead of the app (`scripts/shots.sh specimen`). |
| `-ACEPushTest` | With the dev session, registers for push as a real session would (`PushLocalTests`). |
| `-ACEOpenURL <url>` | Routes that `ace://` link once, after the first load. |
| `-ACESignInStub` | Signed out, with an in-app stub server; one made-up email and password sign in. |
| `-ACESignUpStub confirm\|owned\|instant` | With the sign-in stub: how sign-up answers. |
| `-ACEStubServer 401` | With the sign-in stub: every request answers 401 one second after it starts. |
| `-ACEThreadVoice fake\|listening` | Thread's composer uses a fake voice engine (`listening` starts at once). |
| `-ACEThreadDraft <text>` | Thread's composer opens typing this text. |
| `-ACEVoiceMode fake` | Voice mode uses the scripted engine and the silent speech output (hidden `voice.spoken`); Thread shows Talk. |
| `-ACEVoiceScript "<a>\|<b>"` | What the scripted engine "hears", one utterance per turn. |
| `-ACEVoiceDuplex` | The scripted engine listens while ACE speaks. |
| `-ACEVoiceLive` | The real speech engine in the simulator (it opens the Mac's microphone). |
| `-ACEDeviceFake` | Recorders replace Reminders, Calendar, the composers and link opening (hidden `device.last`). |
| `-ACEDeviceDeny` | With `-ACEDeviceFake`: every recorder answers as if access were refused or the app missing. |
| `-ACEDeviceGmailApp` | With `-ACEDeviceFake`: the mail composer cannot send and the Gmail app's link opens (contract 4.26). |
| `-ACEDeviceWrittenReset` | Forgets at launch which reminder and calendar cards already wrote (`ace.device.written`). |
| `-ACEOpenAIBase <url>` | The ChatGPT sign-in and model calls go to the OpenAI stand-in. |
| `-ACEChatGPTReset` | Forgets the ChatGPT record when it is first read. |
| `-ACEGoogleBaseURL <url>` | Both Google sign-in hosts become the Google stand-in. |
| `-ACEGoogleClientID <id>` | Replaces the build's Google client id (an invalid one gives "Gmail is not set up in this build."). |
| `-ACEGoogleKeychainReset` | Forgets the Gmail record (Keychain) when the session starts. |
| `-ACEMailAccessToken <token>` | Lends this Gmail access token with no sign-in, never refreshed (a stand-in token in tests). |
| `-ACEMailSentReset` | Forgets at launch which reply cards were sent (`ace.mail.sent`). |
| `-ACEShareSeed <text>` | Adds one item entry to the share inbox at launch. |
| `-ACEShareChatSeed <title>\|<text>` | Adds one WhatsApp chat to the share inbox at launch; in the text the two characters `\n` stand for a line break. |

`ACEBaseURL`, `ACEGoogleClientID`, `ACEPush`, `ACESupabaseURL` and `ACESupabasePublishableKey` are also Info.plist keys
the build writes from the xcconfig files; those are build settings, not launch arguments. `FixtureAPI` applies
`complete`, `reopen` and `decide` to its copy (done flag, `progress_label`, `all_done`, `can_day_change`, brief
count, decided row); `send` answers "Filed."; other ops return the state unchanged.

## Project generation

XcodeGen 2.44.1 produces a project that Xcode 27.2 builds; the JSON-format fallback was not needed.

## iPhone controls and the App Group (T51)

Siri phrases ("Ask ACE", "Add to ACE", "Today in ACE", "Open Today in ACE") are App Intents in `ACE/Intents` and need
no entitlement. The widget, the Control Center control and Share to ACE live in two extensions (`ACEWidgets`,
`ACEShare`), embedded in the app. They share the App Group `group.com.aasish.ace`, which holds two files:
`snapshot.json` (the widget's data, written by the app after each load, deleted on sign-out) and `inbox.jsonl`
(shared text, filed by the app on its next load). No token, key or session is ever written there; the extensions
make no network call and read no Keychain item.

`ACE_APP_GROUP` (`YES` in `Config/Shared.xcconfig`) picks the entitlements: with `NO`, neither the app nor the
extensions carry the group; the widget then shows "Open ACE" and Share to ACE says it is off. If your free team
refuses the App Group when you put ACE on the iPhone, add this one line to `Config/Local.xcconfig`:

```
ACE_APP_GROUP = NO
```

Debug-only: `-ACEShareSeed <text>` adds one inbox entry at launch; the hidden elements `hooks.snapshot` and
`hooks.inbox` show what the hooks wrote (`ControlsTests`).
