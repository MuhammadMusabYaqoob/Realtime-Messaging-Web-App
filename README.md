# Real-Time Chat Application

A full-stack real-time messaging application that allows users to register, log in, search for other users, create direct conversations, and exchange messages instantly.

Built with Vue 3, Node.js, Express, Socket.IO, PostgreSQL, and Prisma.

## Features

- User registration, login, and logout
- JWT authentication with access and refresh tokens
- HTTP-only cookies for token storage
- Database-backed sessions and refresh-token rotation
- Search users by display name, username, or email
- Create and access direct conversations
- Persistent message history stored in PostgreSQL
- Real-time messaging using Socket.IO
- Typing indicators and online presence
- Delete individual messages
- Delete direct conversations
- Responsive Vue.js interface

## Tech Stack

**Frontend**
- Vue 3
- JavaScript
- Vite
- Tailwind CSS
- Socket.IO Client

**Backend**
- Node.js
- Express.js
- Socket.IO
- JWT (jsonwebtoken)
- bcrypt
- Cookie Parser

**Database**
- PostgreSQL
- Prisma ORM

**Additional Technologies**
- Git and GitHub
- Redis adapter support (optional; requires Redis configuration)

## How It Works

### 1. Authentication

- Users register with their display name, username, email, and password.
- Passwords are hashed using bcrypt before being stored.
- During login, the backend generates access and refresh tokens.
- Tokens are stored in HTTP-only cookies.
- Refresh tokens are hashed and stored in PostgreSQL as database-backed sessions.
- When the access token expires, the frontend requests a new one using the refresh token.
- Refresh-token rotation updates the stored session token hash.

### 2. User Search and Conversations

- Authenticated users can search for other users by display name, username, or email.
- Users can open direct conversations.
- Existing direct conversations are reused instead of creating duplicates.
- Recent conversations and message history are loaded from PostgreSQL.

### 3. Real-Time Messaging

The application uses HTTP requests for authentication, user search, conversation management, and message history.

Socket.IO handles live communication.

The messaging workflow:

1. The frontend establishes an authenticated Socket.IO connection.
2. The user joins a conversation room after the backend verifies conversation membership.
3. The sender sends a message through Socket.IO.
4. The backend validates the conversation membership and message content.
5. The message is saved in PostgreSQL using Prisma.
6. The saved message is broadcast to other users in the conversation room.

### 4. Typing Indicators and Online Presence

- Socket.IO events communicate when a user starts or stops typing.
- Online presence is tracked using Socket.IO connections and user rooms.
- Users receive presence updates when other users connect or disconnect.

### 5. Message and Conversation Deletion

- Users can delete messages they have sent.
- Deleted messages are marked with a deletion timestamp.
- Users can delete a direct conversation for both participants.
- Socket.IO broadcasts deletion events to update connected clients.

## Project Structure

```text
complete-app/
│
├── frontend/
│   ├── src/
│   │   ├── App.vue
│   │   ├── style.css
│   │   └── main.js
│   ├── package.json
│   └── vite.config.js
│
└── backend/
    ├── src/
    │   ├── controllers/
    │   ├── db/
    │   ├── middlewares/
    │   ├── routes/
    │   ├── app.js
    │   └── server.js
    │
    ├── prisma/
    │   ├── migrations/
    │   └── schema.prisma
    │
    ├── .env.example
    └── package.json
```

## Run Locally

### Prerequisites

- Node.js
- npm
- PostgreSQL

### 1. Clone the Repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
cd YOUR_PROJECT_FOLDER
```

### 2. Configure the Backend

```bash
cd backend
npm install
```

Create a `.env` file using `.env.example` as a reference.

Configure the following environment variables:

```env
PORT=8000
CORS_ORIGIN=http://localhost:5173

DATABASE_URL=your_postgresql_connection_string

ACCESS_TOKEN_SECRET=your_access_token_secret
ACCESS_TOKEN_EXPIRY=15m

REFRESH_TOKEN_SECRET=your_refresh_token_secret
REFRESH_TOKEN_EXPIRY=7d
```

Keep your environment variables private. Never upload your `.env` file to GitHub.

### 3. Set Up the Database

Make sure PostgreSQL is running and your database exists.

Run the Prisma migrations:

```bash
npx prisma migrate dev
npx prisma generate
```

### 4. Start the Backend

```bash
npm run server
```

The backend uses port `8000` by default.

### 5. Configure and Start the Frontend

Open another terminal:

```bash
cd frontend
npm install
```

The frontend defaults to `http://localhost:3000` for the backend.

Since the backend defaults to port `8000`, create a frontend `.env` file:

```env
VITE_API_URL=http://localhost:8000
```

Start the frontend:

```bash
npm run frontend
```

Vite normally runs the frontend at:

```text
http://localhost:5173
```

Open this address in your browser.

## API Routes

All API routes are prefixed with `/api/v1`.

### User Routes

| Method | Endpoint | Description |
|---|---|---|
| POST | `/users/register` | Register a new user |
| POST | `/users/login` | Log in |
| POST | `/users/logout` | Log out |
| GET | `/users/profile` | Get authenticated user profile |
| GET | `/users/search?q=` | Search for users |
| POST | `/users/refresh-token` | Refresh access token |

### Conversation Routes

| Method | Endpoint | Description |
|---|---|---|
| POST | `/conversations/direct` | Open or create a direct conversation |
| GET | `/conversations` | Get recent conversations |
| GET | `/conversations/:conversationId/messages` | Get message history |
| DELETE | `/conversations/:conversationId` | Delete a conversation |
| DELETE | `/conversations/:conversationId/messages/:messageId` | Delete a message |

## Socket.IO Events

### Client to Server

- `conversation:join`
- `message:send`
- `typing:start`
- `typing:stop`

### Server to Client

- `message:new`
- `message:deleted`
- `conversation:deleted`
- `typing:update`
- `presence:update`

## Database

PostgreSQL is used to persist application data.

Prisma manages database models and migrations.

The main models include:

- User
- UserProfile
- Session
- Conversation
- ConversationMember
- Message
- MessageMedia
- MessageRead
- MessageReaction

The current application primarily uses user accounts, sessions, direct conversations, and text messages.

## Redis Adapter (Optional)

The backend contains optional Socket.IO Redis adapter configuration.

Redis can be enabled by providing a valid `REDIS_URL` environment variable. When configured, it allows Socket.IO events to be shared across multiple backend instances.

Redis is not required for the current local single-server setup and is not configured as part of this project's current implementation.

## Current Project Status

- Frontend and backend implemented.
- PostgreSQL database integration implemented.
- JWT authentication and session management implemented.
- Real-time messaging implemented with Socket.IO.
- Local application setup supported.
- Redis adapter is optional and not currently configured.
- Vercel deployment has not been implemented.

## Author

**Muhammad Musab**

GitHub: https://github.com/MuhammadMusabYaqoob
