# Chatly

A real-time chat website for a small circle of friends. It uses Node.js, Express and Socket.IO, with a custom editorial/maximalist interface.

## Included

- Account registration and sign-in (passwords are bcrypt-hashed)
- Optional invite-code gate for new accounts
- Public group rooms and one-to-one direct conversations
- Live messages, online presence and typing indicators
- Profile display names and avatar image URLs
- Responsive layout for phones and desktops

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
```

Copy `.env.example` to `.env`, then set `JWT_SECRET` to a long random value (at least 32 characters). Optionally set `INVITE_CODE` to a shared code so only people who know it can register.

```bash
npm start
```

Open http://localhost:3000.

## Deploy

Deploy as a Node.js web service on a host that supports long-lived WebSocket connections. Set `JWT_SECRET` in the host's environment variables. Set `INVITE_CODE` if you want to restrict registration. Attach persistent storage and mount it so the app's `data/` directory survives restarts and redeploys.

This app is not a static site: GitHub Pages cannot run its Node.js server. A static-only Vercel deployment is also not sufficient; use a Node-compatible host or adapt the backend to a managed database/realtime service.

## Important security notes

- Use HTTPS in production.
- Keep `JWT_SECRET` private and use a strong unique value.
- Do not commit `.env` or the `data/` directory.
- If `INVITE_CODE` is blank, anyone who can reach the website can register.
- This starter stores messages on the server and does **not** provide end-to-end encryption. Do not use it for highly sensitive conversations.
- The JSON file database is suitable only for a small personal prototype. For a larger or production service, replace it with PostgreSQL or another managed database and add backups, rate limits, moderation and operational monitoring.
- Image URLs are supported for avatars; this starter does not implement general file or image attachments.
