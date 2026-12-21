# Codenames Telegram Mini App

Server-authoritative Codenames MVP for Telegram with real-time rooms.

Live: https://app.radwebstudio.ir/

## Stack

- React, Vite, TypeScript, Tailwind
- Express, Socket.IO, MongoDB/Mongoose
- Oracle Cloud, Nginx, PM2

## Layout

- `client/` - frontend
- `server/` - API, sockets, game engine, and models
- `shared/` - types and constants
- `docs/` - deployment documentation

## Commands

Requires Node.js 20.19+.

- Install: `npm install`
- Develop: `npm run dev`
- Build: `npm run build`
- Test: `npm run test`
- Typecheck: `npm run lint`

See [Deployment Guide](docs/DEPLOYMENT.md).

## MVP Status

- Telegram auth and live room flow are implemented.
- Game rules and results are enforced by the server.
- Replay, ownership controls, mobile UI, and MongoDB startup are implemented.
- Remaining work: security, reconnect hardening, accessibility, and release validation.

Current roadmap: [roadmap.md](roadmap.md).
Current progress: [progress.md](progress.md).
