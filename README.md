# Real-Time Chat App

A beginner-friendly full-stack direct messaging app. People can register, sign in, search for another user by name or email, start a conversation, and exchange messages live.

## Features

- Registration, login, refreshable sessions, and logout
- Search users by display name, username, or email
- Direct conversations and recent chat list
- Persistent message history in PostgreSQL
- Live messages, typing indicators, and online presence with Socket.IO
- Delete an individual message or a direct conversation with confirmation
- Responsive Vue interface

## Built with

- Vue 3, Vite, and Tailwind CSS
- Node.js and Express
- Socket.IO for live events
- PostgreSQL and Prisma
- JWT access and refresh tokens in HTTP-only cookies
- Redis adapter for sharing Socket.IO broadcasts across Vercel instances

## How messages travel

The frontend uses HTTP for registration, login, search, and loading chat history. It uses a Socket.IO WebSocket connection for live chat events. The backend checks the user's session and conversation membership, saves each message in PostgreSQL, then broadcasts the saved message to the conversation room. Redis shares broadcasts when Vercel runs more than one backend instance.

## Project folders

- backend: Express API, Socket.IO server, Prisma schema, and migrations
- frontend: Vue app and Vite configuration
- vercel.json: Vercel Services and routing configuration

## Run on your computer

Requirements: Node.js 22.12 or newer, npm, PostgreSQL, and (for multi-instance realtime) Redis.

### Backend

~~~powershell
cd backend
npm install
Copy-Item .env.example .env
~~~

Edit backend/.env with your PostgreSQL connection and private token secrets. REDIS_URL is optional for local development. Keep .env private and do not upload it to GitHub.

Create the database tables and Prisma client:

~~~powershell
npx prisma migrate dev
npx prisma generate
~~~

Start the API and Socket.IO server:

~~~powershell
npm run server
~~~

### Frontend

Open another terminal:

~~~powershell
cd frontend
npm install
npm run frontend
~~~

Vite normally prints http://localhost:5173. The frontend uses http://localhost:3000 for the local backend.

## Deploy to Vercel

This repository is configured as one Vercel project with two services. The frontend and backend share one public domain, so browser cookies stay same-site.

1. Push this repository to GitHub and import it into Vercel.
2. In the Vercel project, set the Framework Preset to Services. Vercel's Services feature is currently in beta.
3. Add these environment variables in Project Settings. Set them for Production and Preview as needed:
   - DATABASE_URL: a hosted PostgreSQL connection string, such as a database provisioned through Vercel Marketplace.
   - ACCESS_TOKEN_SECRET: a long, random private value.
   - ACCESS_TOKEN_EXPIRY: for example, 15m.
   - REFRESH_TOKEN_SECRET: a different long, random private value.
   - REFRESH_TOKEN_EXPIRY: for example, 7d.
   - REDIS_URL: a hosted Redis connection string. This is needed so different Vercel instances can broadcast to the same chat rooms.
   - CORS_ORIGIN: the Vercel app URL. The app uses same-origin routing, so this mainly supports cross-origin development and previews.
4. Deploy once so Vercel builds the frontend and generates the Prisma client.
5. Apply the included Prisma migrations to the hosted database from the backend folder with npx prisma migrate deploy. Use the hosted DATABASE_URL locally without sharing it in chat or committing it.
6. Redeploy, then open the Vercel app URL and create two accounts to try live messaging.

The Vercel configuration routes /api/... and /socket.io/... requests to the backend and all other paths to the Vue frontend. The frontend uses WebSocket transport in production, as required by Vercel's Socket.IO setup.

## Main API routes

All routes start with /api/v1.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | /users/register | Register |
| POST | /users/login | Log in |
| POST | /users/logout | Log out |
| POST | /users/refresh-token | Refresh the session |
| GET | /users/profile | Get the signed-in profile |
| GET | /users/search?q=... | Find users |
| POST | /conversations/direct | Open or create a direct conversation |
| GET | /conversations | Get recent conversations |
| GET | /conversations/:conversationId/messages | Load message history |
| DELETE | /conversations/:conversationId/messages/:messageId | Delete a message you sent |
| DELETE | /conversations/:conversationId | Delete the conversation for both participants |

## Troubleshooting

- Failed to fetch: check that Vercel has deployed both services and that the /api rewrite points to the backend.
- Database errors: confirm DATABASE_URL is set and Prisma migrations have been applied.
- Login or socket authentication errors: confirm token secrets exist in Vercel and try signing in again.
- Live messages do not reach another instance: check REDIS_URL and the Vercel backend logs.
- Socket does not connect: confirm /socket.io is routed to the backend and the client is using WebSocket transport.

## License

This project is for learning and practice. Add a LICENSE file if you plan to distribute it.
