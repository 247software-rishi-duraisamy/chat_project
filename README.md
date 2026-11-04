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
- Docker (for MongoDB, Redis, SeaweedFS and the coturn TURN server)

## Start

1. Install the dependencies: `npm install`
2. Start the infrastructure: `npm run infra:up`
3. Start the shared package, the server and the client: `npm run dev`
4. Open http://localhost:5173

## Server configuration

The server reads these environment variables. The server does not start without the two JWT secrets.

| Variable               | Default                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`    | none, required (32 characters min.)                                     |
| `JWT_REFRESH_SECRET`   | none, required, different from above                                    |
| `PORT`                 | `4000`                                                                  |
| `MONGO_URI`            | `mongodb://localhost:27018/letschat`                                    |
| `REDIS_URL`            | `redis://localhost:6380`                                                |
| `S3_ENDPOINT`          | `http://localhost:8333`                                                 |
| `S3_PUBLIC_URL`        | the value of `S3_ENDPOINT` (the S3 address in the links for browsers)   |
| `S3_REGION`            | `us-east-1`                                                             |
| `S3_BUCKET`            | `letschat-media`                                                        |
| `S3_ACCESS_KEY_ID`     | the local SeaweedFS key; required in production                         |
| `S3_SECRET_ACCESS_KEY` | the local SeaweedFS key; required in production                         |
| `CLIENT_ORIGIN`        | `http://localhost:5173`                                                 |
| `BCRYPT_ROUNDS`        | `12`                                                                    |
| `STUN_URLS`            | `stun:localhost:3478` (a comma-separated list)                          |
| `TURN_URLS`            | `turn:localhost:3478?transport=udp,turn:localhost:3478?transport=tcp`   |
| `TURN_SECRET`          | the local coturn secret; required in production when `TURN_URLS` is set |

To make a secret, run `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

## Authentication

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`
- `PATCH /api/auth/me` with `{ "displayName": "…" }` changes the display name. It cannot change the email or the password.
- The tokens are in httpOnly cookies: an access token (15 minutes) and a refresh token (30 days, sent only to `/api/auth`).
- Each log-in makes a session in MongoDB. A refresh gives a new refresh token. When an old refresh token is used again, the server ends the session.
- The Socket.IO connection needs a valid access token. The client gets new tokens and connects again when the token has expired.
- The server closes a socket when its access token expires. The client then gets new tokens and connects again. A logout closes all sockets of that session at once.

## Rate limits

The server refuses requests over these limits with 429 and a `Retry-After` header. A socket event gets `{ ok: false, error }` instead.

| Action                                    | Limit                                 |
| ----------------------------------------- | ------------------------------------- |
| Log-in, for one email from one address    | 10 in 15 minutes                      |
| Log-in, from one address                  | 100 in 15 minutes                     |
| Sign-up, from one address                 | 10 in 1 hour                          |
| Upload links, for one user                | 60 in 1 minute                        |
| `message:send`, for one user (all tabs)   | 30 in 10 seconds                      |
| Edit, delete and react, for one user      | 30 in 10 seconds                      |
| Typing, read and presence, for one socket | 60 in 10 seconds (extras are dropped) |

Each server process counts in its own memory. Behind a proxy, set Express `trust proxy`, or all users share the address of the proxy.

## Conversations and messages

All these endpoints need a login.

| Endpoint                                                  | Result                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `GET /api/users/search?q=`                                | Users whose display name starts with `q`, or with the email `q` |
| `POST /api/conversations/direct` with `{ "userId": "…" }` | The 1:1 conversation with that user (201 when it is new)        |
| `GET /api/conversations`                                  | Your conversations, newest activity first                       |
| `GET /api/conversations/:id`                              | One conversation                                                |
| `GET /api/conversations/:id/messages?limit=&before=`      | A page of messages, oldest first, and `nextCursor`              |
| `GET /api/messages/search?q=&limit=&before=`              | Your messages that contain `q`, newest first, and `nextCursor`  |

- A user sees only the conversations that they are a member of. Other conversations get 404.
- User search results do not contain emails.
- Message search looks in the text and the file names of all your conversations. It ignores letter case, and it skips deleted and system messages. A click on a result opens the conversation and loads older messages until the result shows.
- A message with a `clientId` that the sender used before in that conversation is not stored again.

## Attachments

| Endpoint                                                                                    | Result                                                         |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `POST /api/uploads` with `{ conversationId, fileName, contentType, size, width?, height? }` | 201: the attachment and a signed upload link (5 minutes)       |
| `GET /api/attachments/:id`                                                                  | 302 to a signed download link, for members of the conversation |

1. The browser asks for an upload link. The server checks the membership, the file type and the size (25 MB max.).
2. The browser sends the file with PUT directly to the storage. The link is signed for the type and the size, so the storage refuses another file.
3. `message:send` gets `attachmentIds` (10 max.). The server checks that the sender uploaded each file to this conversation, that the stored size and type match, and that no other message has the file.
4. A download gets its type and file name from the database. Images, videos and voice messages play in the browser; other files download.

- Allowed types: JPEG, PNG, GIF, WebP, MP4 and WebM videos, WebM, Ogg and MP4 audio, PDF, text, CSV, ZIP and Office files. SVG and HTML are not allowed, because they can contain scripts.
- Voice messages: the 🎤 button records from the microphone, for at most 5 minutes. Chrome records WebM, Firefox Ogg and Safari MP4. The browser sends the length with the upload, because a recorded file often does not contain it. The message sends by itself after the upload; a failed upload can be sent again.
- The local storage is the `letschat-seaweedfs` container. Its S3 port 8333 is open on this computer only. Its keys in `docker-compose.yml` are for local development only.

## Groups

| Endpoint                                                         | Result                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `POST /api/conversations/group` with `{ "name", "memberIds" }`   | A new group (201). You are the owner.                          |
| `PATCH /api/conversations/:id` with `{ "name" }`                 | Renames the group                                              |
| `POST /api/conversations/:id/members` with `{ "userIds" }`       | Adds members                                                   |
| `DELETE /api/conversations/:id/members/:userId`                  | Removes a member. With your own id, you leave the group (204). |
| `PATCH /api/conversations/:id/members/:userId` with `{ "role" }` | Sets the role to `admin` or `member`                           |

| Role   | Rename and add members | Remove members            | Change roles |
| ------ | ---------------------- | ------------------------- | ------------ |
| owner  | yes                    | everyone except the owner | yes          |
| admin  | yes                    | normal members only       | no           |
| member | no                     | no                        | no           |

- A group has at most 256 members. Everyone can leave.
- When the owner leaves, the oldest admin becomes the owner, or else the oldest member.
- Each change writes a system message, for example "Alice added Bob". System messages are never unread.
- Refusals: 403 when your role does not allow the change, 404 for a group of other users, 400 for a direct conversation or invalid input.

## Real-time messages (Socket.IO)

| Event                  | Direction        | Content                                                                                             |
| ---------------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| `message:send`         | client to server | `{ conversationId, text, clientId, replyToId? }`, reply `{ ok, message }` or `{ ok: false, error }` |
| `message:new`          | server to client | The stored message, to all tabs of all members, the sender's tabs too                               |
| `message:edit`         | client to server | `{ messageId, text }` for an own message, reply as for `message:send`                               |
| `message:delete`       | client to server | `{ messageId }` for an own message: text, files and reactions are removed for all members           |
| `message:react`        | client to server | `{ messageId, emoji, on }`: add (`on: true`) or remove your reaction, reply as for `message:send`   |
| `message:updated`      | server to client | The changed message after an edit, a delete or a reaction, to all members                           |
| `conversation:read`    | client to server | `{ conversationId, messageId }`: the user read up to this message                                   |
| `conversation:read`    | server to client | `{ conversationId, userId, lastReadId }`, to all members and the reader's other tabs                |
| `typing`               | client to server | `{ conversationId, typing }`                                                                        |
| `typing`               | server to client | `{ conversationId, userId, typing }`, to the other members                                          |
| `presence:get`         | client to server | A list of user ids (200 max.), reply: the presence of the users who share a conversation with you   |
| `presence`             | server to client | `{ userId, online, lastSeenAt }`, to the users who share a conversation with that user              |
| `conversation:changed` | server to client | `{ conversationId }` after a group change, to all members. The client loads the conversation again. |
| `conversation:removed` | server to client | `{ conversationId }`, to a member who left or was removed                                           |
| `user:updated`         | server to client | `{ id, displayName }` after a name change, to the users who share a conversation with that user     |

- The server stores the message before it sends `message:new`.
- When the client sends the same `clientId` again, the server does not store a second message. It sends the stored message again, and the clients ignore a message id that they already have.
- After a reconnect, the client loads the conversation list and the open conversation again.
- A reaction is one of 👍 ❤️ 😂 😮 😢 🙏. Any member can react to a text message that is not deleted. A reaction does not change the preview or the unread count.
- A reply shows the original message as it is now: an edit or a delete of the original changes the quote.

## Calls

- A direct conversation has a 📞 voice call and a 🎥 video call button. A call rings all tabs of the other person for 30 seconds. One tab answers, and the other tabs stop.
- The browsers connect directly with WebRTC. The server only rings, passes the WebRTC data between the two tabs of the call (`call:invite`, `call:accept`, `call:decline`, `call:end`, `call:signal`) and ends the call when a tab disconnects. WebRTC encrypts the sound and the picture.
- An incoming call plays a ringtone, and the caller hears a quiet tone until the answer. The app makes these sounds with the Web Audio API. When the page is hidden, an incoming call also shows a browser notification. Calls ring also in muted conversations.
- Each user has at most one call. A call to a user in another call ends as "busy".
- The history of the conversation shows each call, for example "Video call · 1:05" or "Missed voice call".
- `GET /api/calls/ice-servers` gives the STUN and TURN servers, with a TURN key for 6 hours in the coturn "REST API" format (user `expiry:userId`, password HMAC-SHA1 with `TURN_SECRET`).
- The `coturn` container is the TURN relay for networks that cannot connect directly. It uses host networking, port 3478 and the UDP ports 49160–49200. For a deployment, open these ports and set `TURN_URLS` to the public address.
- The call state is in the memory of the server process. Calls need one server process until the Socket.IO Redis adapter is in place.

## Notifications

- The sidebar asks once to turn on browser notifications. "Not now" hides the question until the page reloads.
- A new message from another member shows a notification when the page is hidden or has no focus, or when another conversation is open. A click opens the conversation.
- The 🔔 button in the conversation header mutes a conversation. The browser stores the muted conversations, so a mute is for this device only.
- Notifications work only while a LetsChat tab is open. Notifications for a closed browser need Web Push with a service worker, which LetsChat does not have yet.

## Read receipts, typing and presence

- Each member has a read position (`lastReadId`). It only moves forward. Sending a message moves the sender's position to that message.
- The unread count of a conversation is the number of messages from other members after your read position. The server counts it for all conversations with one query.
- The client reports a read only when the conversation is at the bottom and the browser tab is visible.
- A typing client sends `typing: true` at most every 3 seconds. A typing indicator disappears after 5 seconds without a new signal.
- Redis records the open connections of each user. A user is online while at least one tab is connected. The server waits 5 seconds before it reports offline, so a page reload does not show the user as offline.
- If Redis is down, chat works, but presence is off. The server logs one warning for each outage.

## Client addresses

- `/` shows the conversation list.
- `/c/<conversation id>` opens a conversation. A reload keeps it open, and the back button of the browser works.

## Tests and MongoDB

The integration tests (`server/test/*.integration.test.ts`) and the socket tests need the Docker MongoDB, Redis and SeaweedFS (`npm run infra:up`). Attachment tests use their own bucket, `letschat-test-<name>`, and delete it at the end. Each test file uses its own database, `letschat_test_<name>`, and deletes it at the end. In Redis, each test file uses keys that start with `letschat_test_<name>:`, and deletes them.

## Verification

- `npm run typecheck`
- `npm test`
- `npm run lint`
- `npm run build`
