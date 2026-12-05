# KothaCoach — Personal AI English Teacher

KothaCoach is a React/Vite learning app with an Express API, SQLite storage, Gemini AI, real-time voice chat, and an installable PWA.

## Run locally

Prerequisites: Node.js 22.5 or newer.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY`.
3. Start the app with `npm run dev`, then open the local URL printed by the server.

## Production and Android access

- Build the client with `npm run build`, then start the server with `NODE_ENV=production npm start`.
- Publish the app behind HTTPS. Route `/api/*` and the `/ws/live` WebSocket upgrade to the same Express server.
- Android and Windows must use the same public HTTPS hostname to share the same account and learning records. Do not enter the PC's `localhost` address on the phone.
- Set `GEMINI_API_KEY` and `SESSION_SECRET` (a long random secret) in the server environment. Keep secrets on the server; never add them to frontend code.
- To use passwordless email sign-in, set `LOGIN_EMAIL` to the one authorized account, `RESEND_API_KEY`, and a verified `EMAIL_FROM` sender. The app sends one-time links that expire after 10 minutes; requests are throttled. Set `APP_URL` to the public HTTPS address when needed. If `LOGIN_EMAIL` is unset, the existing passcode sign-in remains available.
- Mount durable server storage and set `KOTHACOACH_DATA_DIR` to its path. The default is the `data` folder in the server working directory. Temporary/container filesystems can lose the database and backups when redeployed.
- The server creates a SQLite snapshot on startup, every 24 hours, and before restoring a JSON backup. It keeps the 14 newest snapshots in the `backups` folder inside `KOTHACOACH_DATA_DIR`.
- Settings > Backup & Restore downloads a portable JSON backup. Restore adds missing records and does not replace or delete conflicting existing records; restore to an empty database when a complete copy is required.

Microphone and PWA installation require a secure context: use HTTPS in production (localhost is allowed for local development). Gemini Live voice also requires network access and a server-side Gemini API key.

## Render deployment

The root `render.yaml` defines a Singapore web service with a 1 GB persistent disk. Render persistent disks require a paid web-service plan; review the current price in Render before creating the service.

1. Make a private GitHub repository for this project and push the source to it. Do not commit `.env`, `data`, API keys, or backup files.
2. In Render, choose **New > Blueprint**, connect that repository, and select its `render.yaml`.
3. Configure `LOGIN_EMAIL`, `RESEND_API_KEY`, `EMAIL_FROM`, and `GEMINI_API_KEY` in Render's environment settings. Verify the sender domain with Resend first. Render generates `SESSION_SECRET`; do not share or commit any of these values. `RENDER_EXTERNAL_URL` supplies the public HTTPS link origin automatically.
4. Review the paid service and persistent disk, then create the Blueprint. Wait for the `/api/health` check to pass and open the HTTPS `onrender.com` address.
5. To carry over local learning data, first download **Settings > Backup & Restore > Download Full Backup** from the local app. Sign into the deployed app using the configured email address and restore that file. Keep the downloaded backup as an extra copy.

The Render disk stores the remote SQLite database and server-side snapshots across deploys. The local `data` folder and Render database are separate; use the app's backup/restore flow to transfer learning records. Render's persistent disk also has its own daily snapshots, but keep independent JSON backups.
