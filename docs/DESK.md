# Sthyra Desk in ACE

ACE can read your project tool, Sthyra Desk, so the Brief shows what is late and what waits on a client. It only reads. It never changes anything on the desk.

## How it connects

In the desk's Settings ("Mobile app and other programs") you make a key, and the desk shows it once with a QR code. You scan that code in ACE (or paste the key). The phone checks that the code points at the desk's own address, sends it to ACE's server once, and keeps nothing. The server checks the address again, character for character, then asks the desk once whether the key works. Only then is the key stored.

## What is stored

On ACE's server, in one row per user:

- the desk's address, its name, and the first 10 characters of the key (the same part the desk's own Settings shows);
- the key itself, sealed (AES-256-GCM with a secret that lives only in the server's settings on Vercel, never on the Mac or the phone). Nothing ever sends the key back: not the app, not the assistant, not the Claude connector, not a log;
- when it connected, when the desk last answered, and how long to wait if the desk said it was busy;
- a short digest for the Brief card: project counts, project names and client names, delivery dates, the late and this-week deadlines, and which deliverables wait for a client reply. No money amounts, no contacts, no phone numbers, no emails, no tax ids.

A second small list remembers the suggestions you added or skipped, so they do not come back.

## When ACE talks to the desk

- when you connect;
- when you tap "Refresh now" in Settings (at most once every 30 seconds);
- before showing the Brief, if the digest is 10 minutes old or more;
- when you ask the assistant about a project;
- when you tap "Add" on a chase suggestion (one look at the client's contacts, to name the person and save their phone if you have none for them).

Only `GET` requests, only to the allowed desk address, never following a redirect. If the desk refuses the key, ACE stops calling it until you scan a new code (the desk locks an address out after 30 refused keys in 10 minutes). If the desk says it is busy, ACE waits as long as it asks. If it does not answer, the card keeps the last numbers and shows their age.

## What the model sees

Only when you ask about the desk, and only a fixed list of fields: the overview's counts, project rows and deadlines; or, for one project, its stage, dates, manager, counts, milestones, deliverables, open tasks, the team, contact names and roles (with only "has a phone: yes or no"), the contract value and status, and invoice amounts and dates. Every text is cut to one line. Tax ids, emails, phone numbers, addresses, the contract number, documents, files and client comments are never sent; the assistant answers "That stays on the desk."

A desk fact becomes one of your items only when you tap "Add" on a suggestion. Connecting, refreshing and asking the assistant never create an item.

## How to disconnect

In ACE: tap the "ACE" wordmark, then "Sthyra Desk", then "Disconnect". ACE deletes the key and the digest at once and stops showing the card.

Then, in the desk's Settings, under "Mobile app and other programs", click "Switch off" beside the key. Do both: switching it off in the desk is what makes the key useless everywhere. If the phone is lost, switching the key off in the desk is enough on its own.
