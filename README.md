# LetsChat

A realtime chat application: React + Vite on the web, Node.js + Express + Socket.IO on the server, MongoDB for data.

## Structure

| Path              | Content                                                         |
| ----------------- | --------------------------------------------------------------- |
| `packages/shared` | Types that the client and the server share (socket events, API) |
| `server`          | Express API, Socket.IO server, Mongoose                         |
| `client`          | React app, Tailwind CSS                                         |

## Requirements

- Node.js 24 or later
- Docker (for MongoDB, Redis and MinIO)

## Start

1. Install the dependencies: `npm install`
2. Start the infrastructure: `npm run infra:up`
3. Start the shared package, the server and the client: `npm run dev`
4. Open http://localhost:5173

## Server configuration

The server reads these environment variables. The server does not start without the two JWT secrets.

| Variable             | Default                              |
| -------------------- | ------------------------------------ |
| `JWT_ACCESS_SECRET`  | none, required (32 characters min.)  |
| `JWT_REFRESH_SECRET` | none, required, different from above |
| `PORT`               | `4000`                               |
| `MONGO_URI`          | `mongodb://localhost:27018/letschat` |
| `CLIENT_ORIGIN`      | `http://localhost:5173`              |
| `BCRYPT_ROUNDS`      | `12`                                 |

To make a secret, run `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

## Authentication

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`
- The tokens are in httpOnly cookies: an access token (15 minutes) and a refresh token (30 days, sent only to `/api/auth`).
- Each log-in makes a session in MongoDB. A refresh gives a new refresh token. When an old refresh token is used again, the server ends the session.
- The Socket.IO connection needs a valid access token. The client gets new tokens and connects again when the token has expired.
- The integration test `server/test/mongoStore.integration.test.ts` needs the Docker MongoDB (`npm run infra:up`). It uses the database `letschat_test`.

## Verification

- `npm run typecheck`
- `npm test`
- `npm run lint`
- `npm run build`
