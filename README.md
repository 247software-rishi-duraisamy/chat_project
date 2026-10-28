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
- `PATCH /api/auth/me` with `{ "displayName": "…" }` changes the display name. It cannot change the email or the password.
- The tokens are in httpOnly cookies: an access token (15 minutes) and a refresh token (30 days, sent only to `/api/auth`).
- Each log-in makes a session in MongoDB. A refresh gives a new refresh token. When an old refresh token is used again, the server ends the session.
- The Socket.IO connection needs a valid access token. The client gets new tokens and connects again when the token has expired.

## Conversations and messages

All these endpoints need a login.

| Endpoint                                                  | Result                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `GET /api/users/search?q=`                                | Users whose display name starts with `q`, or with the email `q` |
| `POST /api/conversations/direct` with `{ "userId": "…" }` | The 1:1 conversation with that user (201 when it is new)        |
| `GET /api/conversations`                                  | Your conversations, newest activity first                       |
| `GET /api/conversations/:id`                              | One conversation                                                |
| `GET /api/conversations/:id/messages?limit=&before=`      | A page of messages, oldest first, and `nextCursor`              |

- A user sees only the conversations that they are a member of. Other conversations get 404.
- Search results do not contain emails.
- A message with a `clientId` that the sender used before in that conversation is not stored again.

## Real-time messages (Socket.IO)

| Event          | Direction        | Content                                                                                             |
| -------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| `message:send` | client to server | `{ conversationId, text, clientId, replyToId? }`, reply `{ ok, message }` or `{ ok: false, error }` |
| `message:new`  | server to client | The stored message, to all tabs of all members, the sender's tabs too                               |

- The server stores the message before it sends `message:new`.
- When the client sends the same `clientId` again, the server does not store a second message. It sends the stored message again, and the clients ignore a message id that they already have.
- After a reconnect, the client loads the conversation list and the open conversation again.

## Client addresses

- `/` shows the conversation list.
- `/c/<conversation id>` opens a conversation. A reload keeps it open, and the back button of the browser works.

## Tests and MongoDB

The integration tests (`server/test/*.integration.test.ts`) need the Docker MongoDB (`npm run infra:up`). Each test file uses its own database, `letschat_test_<name>`, and deletes it at the end.

## Verification

- `npm run typecheck`
- `npm test`
- `npm run lint`
- `npm run build`
