# Setting up ACE on your iPhone

About 15 minutes for steps 1 to 6, once, and about 10 more for Gmail and WhatsApp (steps 7 and 8). Do the steps in
this order. Each step says what you will see, what to do if it does not work, and what to tell the orchestrator
afterwards.

Two rules for every step:

- Nobody needs your passwords. You type them only into the iPhone, Xcode or the Supabase website, never into a chat,
  a message or a mail. The orchestrator never asks for one; if something seems to, stop and say so.
- When a step goes wrong, a photo of the iPhone screen (or a screenshot on the Mac) is the best thing to send. Make
  sure no password is visible in it.

What you need: the iPhone, its cable, the Mac with the ACE folder on the Desktop, your Apple ID, an email address you
can open on the iPhone, your ChatGPT login, and for step 7 the Google account whose mail ACE should read.

---

## 1. Put ACE on the iPhone

1. On the iPhone: open **Settings**, **Privacy & Security**, scroll to the bottom, tap **Developer Mode** and switch
   it on. The iPhone asks to restart; let it, then tap **Turn On** when it asks again after the restart. (If you did
   this before, skip it.)
2. Connect the iPhone to the Mac with the cable. If the iPhone asks "Trust This Computer?", tap **Trust** and type the
   iPhone's passcode.
3. On the Mac, open **Xcode**. In the menu bar click **Xcode**, **Settings…**, then the **Accounts** tab. If your
   Apple ID is not listed, click **+** at the bottom left, choose **Apple Account** and sign in. Close the window.
4. In Finder open the folder **Desktop**, **ace**, **ios** and double-click **ACE.xcodeproj**.
5. In Xcode's left column click the blue **ACE** at the very top. In the middle, under **Targets**, click **ACE**, then
   the tab **Signing & Capabilities**. Next to **Team**, pick your name. Do the same for the two other targets in that
   list, **ACEWidgets** and **ACEShare** (they are the widget and Share to ACE).
6. At the top of the Xcode window, click the device name (next to the word ACE) and choose your iPhone.
7. Press the **Run** button (the triangle at the top left). The first build takes a few minutes. ACE opens on the
   iPhone by itself.

What you see: ACE's dark screen with the word **ACE** and "Your day, in one thread.", an email field, a password field
and **Sign in**.

If it does not work:

- The iPhone says the developer is not trusted: on the iPhone open **Settings**, **General**, **VPN & Device
  Management**, tap your Apple ID, tap **Trust**. Then press Run in Xcode again.
- Xcode shows a red message that mentions **App Groups** or "group.com.aasish.ace": your free Apple team does not
  allow the shared folder the widget and Share to ACE use. Do not change anything yourself; tell the orchestrator
  "the App Group was refused". An agent switches it off for your phone with one line; ACE then works without the
  widget's figures and without Share to ACE.
- Any other red message in Xcode: take a screenshot of it and send it.

Good to know: with a free Apple team, the iPhone stops opening ACE after 7 days. Plug it in and press Run again to
renew it (nothing in ACE is lost).

Tell the orchestrator: "ACE is on the phone", or the screenshot. Also say which team you picked, so an agent can save
that choice for the next builds.

---

## 2. Make your account in ACE

Before you start: tell the orchestrator "I am about to make my account". It first checks that the project holds no
account yet, and after this step that it holds exactly one confirmed account (it looks at the count only, never at
an address).

Do this as the very first thing after ACE is on the phone, and in one go:

1. On ACE's first screen, tap **First time here? Create your account** at the bottom. The headline changes to
   **Make it yours.**
2. Type your email address and a new password of at least 10 characters. Tap **Create account**. (If the iPhone
   offers to save the password, that is fine: choose **Save Password** or **Not Now**.)
3. ACE shows **Check your mail.** and "Tap the link sent to (your address), then come back."
4. Open your mail on the iPhone. Find the mail from Supabase (the service ACE's data lives in; it may be in the spam
   folder) and tap its link. A web page opens; you can close it.
5. Go back to ACE and tap **I tapped it**. ACE opens on your Brief. (ACE also tries by itself every few seconds while
   it waits.)
6. Right away, sign in once more with the password you chose. Tap **ACE** at the top of the screen to open Settings, scroll to
   **Account**, tap **Sign out**, then type your email and the password you just chose and tap **Sign in**. Your Brief
   comes back. This proves the account opens with your password.

If it does not work:

- ACE says **ACE already has its owner. Sign in instead.** and you have never made an ACE account before: **stop**.
  Do not try other addresses. Tell the orchestrator exactly that sentence. Someone else's account got there first and
  has to be removed before you can make yours.
- ACE says **That did not match. Try again.** in step 6: **stop** and tell the orchestrator. The account must be
  checked before you go on.
- No mail after a few minutes (ACE then shows "No mail? Use the email of your Supabase account, or ask for the account
  to be added by hand."): look in spam once more, then tell the orchestrator "no confirmation mail". It will propose
  adding the account by hand.
- **Too many tries. Wait a minute.**: wait one minute, then try again.

Tell the orchestrator: "account made and signed in", or the sentence ACE showed.

---

## 3. Close the door behind you (Supabase, 2 minutes)

ACE has one owner: you. The database already refuses a second account. These two switches are the second lock.

1. On the Mac, open **supabase.com** in the browser and sign in to your Supabase account.
2. Open the project **ace**.
3. In the left column click **Authentication**, then the sign-in settings (the page is called **Sign In /
   Providers**; on some versions **Settings**).
4. Find **Allow new users to sign up** and switch it **off**. Click **Save** if the page shows a Save button.
5. On the same page, under **Email**, make sure **Confirm email** is **on**. Leave it on, always. (It is what stops a
   made-up address from ever becoming a working account.)

What you see: the switch for new sign-ups is grey (off); "Confirm email" is green (on).

If it does not work: if you cannot find either switch, take a screenshot of the page and send it.

Tell the orchestrator: "sign-ups are off, Confirm email is on". It then checks once more that there is exactly one
confirmed account.

---

## 4. Connect ChatGPT

This lets ACE answer you on your own ChatGPT plan. Your ChatGPT sign-in stays on the iPhone; ACE's server never sees
it.

1. In ACE, tap **ACE** at the top of the screen. Settings opens.
2. Under **ChatGPT** you see **Use your ChatGPT plan** and a button **Continue with ChatGPT**. Tap it.
3. The iPhone asks whether ACE may use "openai.com" to sign in. Tap **Continue**.
4. OpenAI's sign-in page opens. Sign in with your ChatGPT login as you normally do.
5. OpenAI asks whether ACE may use your plan. Allow it.
6. The page closes by itself. ACE shows **You're using your ChatGPT plan** once; tap **Got it**.
7. Settings now shows **Using ChatGPT plan**, your email, the model, and **Answers come from: ChatGPT plan**. Tap
   **Done**. Under the Thread composer you see the quiet line **Using ChatGPT plan**.
8. Try it: in Thread type "Call the bank" and send. ACE answers **Filed.**

If it does not work:

- **Sign-in was cancelled.**: you closed the page or declined. Tap **Continue with ChatGPT** again.
- **ChatGPT signed in, but plan use was not allowed. Try again and allow it.**: tap **Continue with ChatGPT** again and
  allow plan use on OpenAI's page.
- **That did not work. Try again.**: try once more. If it repeats, take a photo of the screen.
- OpenAI's page says ACE is not allowed, or never asks about your plan: stop and tell the orchestrator exactly what the
  page said. There are fallbacks (signing in on the Mac, or the Claude path), and the choice is yours.
- After a message ACE says **Your ChatGPT plan cannot be used here.**: tell the orchestrator that sentence.
- **Usage limit reached.**: your plan's limit for now is used up. Tap **Manage usage** to see it in ChatGPT.
- **ChatGPT is disconnected. Connect it again in Settings.**: open Settings and tap **Continue with ChatGPT** again.
  This also happens if ACE is not opened for 30 days.

Tell the orchestrator: "ChatGPT connected and a message was filed", or the sentence ACE showed.

---

## 5. Allow the microphone, speech, Reminders and Calendar when asked

ACE asks for each one the first time it needs it. Each question shows once; your answer is kept.

| When | What the iPhone asks | Tap |
|---|---|---|
| Soon after you sign in (ACE loads your day) | ACE would like full access to your Calendar | **Allow Full Access** |
| The first time you tap **Talk** (the wave sign next to the microphone in Thread) or the microphone | ACE would like to access the Microphone | **Allow** |
| Right after | ACE would like to access Speech Recognition | **Allow** |
| The first time you tap **Add reminder** on a card (or say it in Talk) | ACE would like full access to your Reminders | **Allow Full Access** |

Try voice: in Thread tap **Talk**. The screen says **Listening**. Say "Remind me to call the bank at four". ACE
answers aloud and shows a card with **Add reminder**. Say "Add reminder" (or tap it). ACE says **Added to
Reminders.** Tap **End** to close.

Good to know:

- The Calendar question says ACE reads meeting times. ACE also adds a calendar block, but only when you tap **Add to
  calendar** on a card (or say those words in Talk).
- ACE never sends a mail or a message itself. For Mail, Messages, WhatsApp, a call or Maps, it opens the other app with
  everything filled in, and you press send yourself. The one exception is a Gmail reply (step 7): it leaves from ACE,
  and only when you tap **Send** on the reply you have read.

If it does not work:

- You tapped **Don't Allow** by mistake: ACE then says, for example, **Reminders is off for ACE. Turn it on in
  Settings.** Open the iPhone's **Settings**, scroll down to **ACE**, and switch on what is off (Calendars, Reminders,
  Microphone, Speech Recognition).
- There is no **Talk** button: tell the orchestrator "no Talk button".
- ACE cuts itself off while it speaks on the loudspeaker, or does not hear you well: tell the orchestrator what you
  noticed (and whether it was the loudspeaker, earphones or the car).

Tell the orchestrator: "voice works", or what happened.

---

## 6. Optional extras (a minute each)

Do any of these whenever you like. None is needed for ACE to work.

**"Talk to ACE" in Control Center.** Swipe down from the top right corner of the screen. Tap **+** at the top left (or
touch and hold an empty spot), then **Add a Control**. Search for **ACE** and tap **Talk to ACE**. From then on, one
tap in Control Center opens ACE listening.

**The Action Button** (iPhone 15 Pro and later). Open the iPhone's **Settings**, **Action Button**. Swipe to
**Controls**, tap **Choose a Control**, search **ACE** and pick **Talk to ACE**. A press of the side button then
opens ACE listening.

**The widget.** On the Home Screen, touch and hold an empty spot until the icons wiggle, tap **Edit**, then **Add
Widget**. Search **ACE**, choose **Today's three**, pick the small or the medium size, tap **Add Widget**, then
**Done**. It shows what ACE loaded today. If it says **Open ACE** and "Nothing loaded today.", open ACE once.

**Siri.** Nothing to set up. Say "Ask ACE" or "Talk to ACE" (opens ACE listening), "Add to ACE" (Siri asks "What
should I add?"), "Today in ACE" or "What's on today in ACE" (Siri reads today's open items), or "Open Today in ACE".

**Share to ACE.** In Safari or any app, tap the Share button, then **ACE** in the row of apps (if it is not there,
tap **More** and switch ACE on). Tap **Add to ACE**. ACE files it the next time you open it.

**Your Shortcuts.** ACE may offer to run one of your own Shortcuts, but only one whose name you typed in. In ACE open
Settings (tap **ACE** at the top), find **Shortcuts**, type the exact name of the Shortcut as it appears in the
Shortcuts app and tap **Add**. Up to twelve. ACE runs one only when you tap its button.

**A weekly limit in ChatGPT.** In ACE's Settings, under ChatGPT, tap **Manage usage**. ChatGPT's usage page opens;
there you can set how much of your plan ACE may use.

If one of these does not work: send a photo of the screen. If the widget always says **Open ACE**, or ACE is missing
from the Share sheet, tell the orchestrator; it is probably the App Group from step 1.

Tell the orchestrator: which extras you added, and anything that looked wrong.

---

## 7. Connect Gmail

This lets ACE read the mail that waits on you and write replies. A reply leaves only when you tap **Send** in ACE.
Your Google sign-in stays on the iPhone; ACE's server never keeps it.

It has three parts. Part A is on the Mac and can be done any time. Parts B and C are on the iPhone and come after the
orchestrator has put a new build with your Google client on it.

### A. Make your Google client (on the Mac, about 5 minutes)

1. In the browser, sign in to Google as the account whose mail ACE should read (your company Gmail).
2. Open **console.cloud.google.com/auth/overview/personal**. If Google asks you to make a project first, make one with
   any name (no billing is needed) and accept the terms.
3. Choose the platform **iOS**. In **Bundle ID** type `com.aasish.ace`. Leave **App Store ID** and **Team ID** empty.
4. Tick the box **Use this client for an AI-powered agent**. Why: ACE is an assistant that acts on your mail, and
   Google asks apps like that to say so. This box cannot be changed after the client is made.
5. Continue. Google shows the new client.
6. Copy the **Client ID** (a long name that ends in `.apps.googleusercontent.com`) and send it to the orchestrator.
   It is public, so it is safe to send. An iPhone client has no secret. If any page shows something called a secret,
   do not copy it and do not send it.

What you see: a page that says the client was made, with its Client ID.

If it does not work:

- The page says **Some requested APIs could not be auto-enabled**: in the left menu open **APIs & Services**,
  **Library**, search **Gmail API**, open it and press **Enable**.
- **Personal** is not offered (the page asks you to choose an audience instead): with your company mailbox choose
  **Internal**. With a personal Gmail choose **External**; then on the **Audience** page press **Publish app**, so it
  says **In production**. Never leave it in **Testing**: the sign-in would stop every 7 days.
- Anything else: take a screenshot of the page and send it.

Tell the orchestrator: the Client ID, and nothing else from Google. It puts the Client ID into ACE, and you run ACE
from Xcode again as in step 1 (step 1, items 6 and 7).

### B. Connect (on the iPhone, one minute)

1. In ACE, tap **ACE** at the top of the screen. Settings opens. Scroll to **Gmail**. It says "ACE reads the mail that
   waits on you and writes replies. Nothing is sent until you tap Send." Tap **Connect Gmail**.
2. The iPhone asks whether ACE may use "google.com" to sign in. Tap **Continue**.
3. Google's page opens. Choose your account (sign in if it asks).
4. If Google shows **Google hasn't verified this app** (only with the External choice above): tap **Advanced**, then
   **Go to ACE**.
5. Google lists what ACE asks for. Tick **both** Gmail boxes (read your mail; manage drafts and send), then tap
   **Continue**.
6. The page closes by itself. Settings now shows **Connected** and your address, and a **Disconnect** button.

If it does not work:

- **Sign-in was cancelled.**: you closed the page or declined. Tap **Connect Gmail** again.
- **Gmail signed in, but a box was left unticked. Try again and allow both.**: tap **Connect Gmail** again and tick
  both Gmail boxes. ACE keeps nothing from a sign-in with a box left empty.
- **That did not work. Try again.**: try once more. If it repeats, take a photo of the screen.
- **Gmail is not set up in this build.** and no button: the build on the phone does not hold your Client ID yet. Tell
  the orchestrator that sentence.
- Google's own page says your organisation's admin has to allow the app, or that access is blocked (company mailbox
  only): this is your company's Google Workspace admin's to lift, not yours and not ACE's. The admin opens the Google
  Admin console, **Security**, **Access and data control**, **API controls**, **Manage App Access**, **Configure new
  app**, searches for your Client ID, and sets **Access to Google data** to **Trusted**. Then tap **Connect Gmail**
  again. Tell the orchestrator if the admin needs the Client ID; it is the same one you sent.

Tell the orchestrator: "Gmail connected", or the sentence ACE (or Google's page) showed.

### C. Try it (on the iPhone, a few minutes)

1. In Thread type **What mail is waiting?** ACE lists the unread mail that needs you, sender and subject, with the
   line **Gmail · just now** under it. Promotions, social mail and updates are left out.
2. Then **Read the first one.** ACE tells you what it says.
3. Start with a reply to yourself, so a mistake goes nowhere: send yourself a mail from Gmail, ask ACE again what is
   waiting, then say **Reply that I got it**. ACE shows a card with **Reply to**, **Subject** and **Says**, and a
   button **Review reply**.
4. Tap **Review reply**. The reply sheet shows who it goes to (the real address, worked out from the mail itself), the
   subject and the text. Change the text if you like. If the mail had other people on it, **Also to the (n) others**
   adds them; it is off unless you switch it on.
5. Tap **Send**. ACE says **Sent.** Open Gmail: the reply is in the same conversation. Back in Thread the card says
   **Sent.** and its button no longer works.
6. **Save as draft** instead of Send puts the reply in Gmail's drafts and sends nothing (**Saved in Gmail drafts.**,
   then **Open Gmail**).

How sending works, said plainly:

- A reply leaves only when you tap **Send** in the reply sheet. ACE never sends by itself, never by voice (saying
  "Review reply" in Talk opens nothing; tap it on the screen), and never from a reply you did not see.
- One tap sends one mail, once. If ACE says **Gmail did not answer. Try again.** or **Not sure it went. Check Sent in
  Gmail before trying again.**, you may tap **Try again**: it repeats the same draft, so it can never send a second
  copy.
- If the sheet says **That draft is gone. If it was sent, it is in Sent in Gmail.**, look in Gmail's **Sent** before
  you write the reply again.
- If it says **An earlier try may have gone out. Check Sent in Gmail before sending again.**, do the same.

If it does not work:

- **Gmail is not connected. Connect it in Settings.** or **Gmail is disconnected. Connect it again in Settings.**: open
  Settings and tap **Connect Gmail** again. It also happens when you are asked to sign in to ACE again: signing out
  of ACE (or ACE ending your session) disconnects Gmail too, and you tap **Connect Gmail** once more after signing in.
- **Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE.** (company mailbox only): your
  company's admin lifts this, as in part B above. You do not need to connect again.
- **The Gmail API is off in your Google project. Turn it on, then try again.**: on the Mac, in Google's console, open
  **APIs & Services**, **Library**, **Gmail API**, **Enable**.
- **Gmail did not allow this. Connect it again and allow both boxes.**: tap **Disconnect**, then **Connect Gmail**, and
  tick both boxes.
- Google refuses the Gmail calls in any other way after you ticked the agent box in part A: stop and tell the
  orchestrator the sentence. Do not make a second client without the box ticked yourself.
- **Gmail is busy. Try again in a minute.**: wait a minute.
- A reply went to the wrong conversation, or arrived from an address you did not expect: tell the orchestrator.

Good to know:

- ACE keeps none of your mail. It reads it when you ask and shows you its own summary in Thread. The assistant sees
  names, never addresses; numbers, emails, links and one-time codes are hidden from it.
- Gmail works only while the iPhone is in use: there is no mail in the morning notification.
- Before you ever delete ACE from the iPhone, open Settings in ACE and tap **Disconnect** under Gmail first. The
  sign-in is kept in the iPhone's secure storage (the Keychain), which outlives the app. The other way to cut the
  connection is in your Google account (myaccount.google.com): **Security**, then **Third-party apps and services**
  (Google also calls it "Your connections to third-party apps and services"), ACE, and remove its access.
- Connect Gmail again if you change your Google password, remove ACE in your Google account, or do not use ACE for six
  months.

Tell the orchestrator: "ACE listed my mail and my reply arrived in the right conversation", or the step and the
sentence that stopped you.

---

## 8. WhatsApp

What works, and what cannot, said first:

- ACE cannot read your WhatsApp by itself, and it never sends a WhatsApp message in your name. WhatsApp offers no way
  for any app to read a personal account, and the iPhone shows one app nothing of another app's messages. Unofficial
  tools that link a second "device" to your number are not used: they break WhatsApp's terms, and WhatsApp bans
  numbers for them.
- What ACE does: (1) the one-tap send from Stage 7: a card's **WhatsApp** button opens WhatsApp with the person and the
  text filled in, and you press send there; (2) **Share to ACE** for a chat you choose: ACE reads it and files what
  needs you.

**A whole chat (Export Chat).**

1. In WhatsApp open the chat. Tap the person's or group's name at the top.
2. Scroll down and tap **Export Chat**.
3. Choose **Without Media** (smaller and quicker) or **Attach Media**. ACE reads only the messages either way; photos,
   voice notes and files show as "[media]".
4. In the share sheet tap **ACE** (if it is not in the row, tap **More** and switch ACE on).
5. ACE's sheet shows the chat's name, "(count) messages, last on (day)" and "ACE reads the last (n) messages and files
   what needs you. Numbers, emails and links are hidden from the assistant." Tap **Let ACE read it**.
6. It says **Saved. ACE reads it the next time you open it.** Tap **Done**. The chat waits on the iPhone until then,
   so open ACE soon after sharing.
7. Open ACE. Thread shows your line "Read this chat and file what needs me." with "[Shared: (name), (n) lines]" under
   it, and ACE files what needs you (in Later). The chat itself is not stored by ACE; it is deleted from the iPhone's
   hand-over file once ACE has read it.

**A few messages.** In the chat, touch and hold a message, tap **Select** (or **More…**), tick the messages you want,
and tap the share button. Choose **ACE**. If ACE recognises them as a chat it offers **Let ACE read it** as above; a
longer piece of text shows "Add puts this line in Later. ACE can also read all of it and file what needs you.
Numbers, emails and links are hidden from the assistant." with **Let ACE read it** and **Add to ACE**; a short one
shows **Add to ACE** ("ACE puts it in Later."). What WhatsApp hands over for selected messages is something only your
iPhone shows; if ACE is not offered there, use Export Chat.

If it does not work:

- **ACE could not read that file.**: tell the orchestrator, and say whether you chose Without Media or Attach Media.
- **Share to ACE is off in this build.**: it is the App Group from step 1; tell the orchestrator.
- ACE is not in the share sheet at all: tap **More** at the end of the row and switch ACE on.
- After opening ACE nothing appears in Thread: open ACE once more after a minute (it reads the chat after it has
  loaded your day). If it still does not appear, tell the orchestrator.

Tell the orchestrator: "a WhatsApp chat was filed", or what ACE showed.

---

## When you are done

Tell the orchestrator one of these:

- "It runs": a spoken sentence was filed and answered aloud on your ChatGPT plan, ACE listed your waiting mail, one
  reply you sent from ACE arrived in the right conversation, and a shared WhatsApp chat was filed.
- Or the number of the step that stopped you and the sentence ACE showed (or a photo of the screen).

Never send the orchestrator a password, a code from Google or anything Google calls a secret. The only thing you hand
back from Google is the Client ID.
