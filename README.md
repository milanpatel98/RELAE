# Relae

Send a message, photo or file between your phone and your computer. Copy it on one, it's on the other.

- **One message.** The newest replaces the last. Nothing is kept anywhere else.
- **End-to-end encrypted.** Each pair of devices shares its own key, set up by scanning a QR code.
- **Alerts in the background.** Messages reach the computer and phone even when Relae is closed.
- **Text, photos and files** up to 25 MB, to one device or several.

## Use it

Open **https://milanpatel98.github.io/relae/**

- **Computer (Edge or Chrome):** click **Install** in the top bar so Relae runs as its own app window.
- **iPhone (Safari):** tap Share → **Add to Home Screen**, then open Relae from the Home Screen.
- Name each device, turn on alerts, then scan the computer's code with the phone.

## How it works

```
iPhone ──(encrypted)──► relay ──Web Push──► PC
   ▲                                         │
   └───────────── Web Push ◄── relay ◄───────┘
```

- `index.html`, `app.js`, `app.css`: the app (a PWA served by GitHub Pages)
- `sw.js`: receives messages in the background and shows alerts
- `core.js`: encryption, pairing, sending and receiving
- `relay/worker.js`: a stateless Cloudflare Worker that sends Web Push. Photos and files wait there, encrypted, only until the other device picks them up (then they are deleted; they expire after one hour regardless)

## Deploy the relay

```sh
cd relay
npx wrangler kv namespace create FILES     # put the id in wrangler.toml
npx wrangler secret put VAPID              # {"publicKey": "...", "privateJwk": {...}}
npx wrangler deploy
```

Set `RELAY` in `core.js` to the Worker's URL.

© 2026 The Neural Horn
