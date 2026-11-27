import http from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import jwt from "jsonwebtoken";
import { app } from "./app.js";
import { connectDB } from "./db/db.js";
import { prisma } from "./db/db.js";

// Create HTTP server
const server = http.createServer(app);

// Create Socket.IO server
const io = new Server(server, {
    cors: {
        origin: process.env.CORS_ORIGIN,
        credentials: true
    }
});

app.set("io", io);

// Redis shares Socket.IO room broadcasts across Vercel instances.
let redisReady = Promise.resolve();
if (process.env.REDIS_URL) {
    const redisPublisher = createClient({ url: process.env.REDIS_URL });
    const redisSubscriber = redisPublisher.duplicate();
    redisPublisher.on("error", (error) => console.error("Redis publisher error:", error));
    redisSubscriber.on("error", (error) => console.error("Redis subscriber error:", error));
    redisReady = Promise.all([redisPublisher.connect(), redisSubscriber.connect()])
        .then(() => {
            io.adapter(createAdapter(redisPublisher, redisSubscriber));
            console.log("Socket.IO Redis adapter connected");
        })
        .catch((error) => {
            console.error("Socket.IO Redis adapter failed:", error);
            throw error;
        });
}

// A browser socket uses the HTTP-only cookie created during login.
io.use(async (socket, next) => {
    try {
        await redisReady;
    } catch {
        return next(new Error("Live chat is temporarily unavailable"));
    }
    try {
        const cookieHeader = socket.handshake.headers.cookie ?? "";
        const accessToken = cookieHeader
            .split(";")
            .map((cookie) => cookie.trim())
            .find((cookie) => cookie.startsWith("accessToken="))
            ?.slice("accessToken=".length);

        if (!accessToken) {
            return next(new Error("Please log in to connect to chat"));
        }

        const decodedToken = jwt.verify(
            accessToken,
            process.env.ACCESS_TOKEN_SECRET
        );
        const session = await prisma.session.findUnique({
            where: { id: decodedToken.sessionId },
            select: {
                userId: true,
                expiresAt: true,
                revokedAt: true,
                user: {
                    select: {
                        accountStatus: true,
                        deletedAt: true
                    }
                }
            }
        });

        if (
            !session ||
            session.userId !== decodedToken.userId ||
            session.revokedAt ||
            session.expiresAt <= new Date() ||
            session.user.accountStatus !== "ACTIVE" ||
            session.user.deletedAt
        ) {
            return next(new Error("Your login session is no longer active"));
        }

        socket.data.userId = session.userId;
        socket.data.sessionId = decodedToken.sessionId;
        next();
    } catch {
        next(new Error("Please log in again to connect to chat"));
    }
});

io.on("connection", (socket) => {
    console.log("A new user connected:", socket.id);

    const userRoom = "user:" + socket.data.userId;
    const wasAlreadyOnline = Boolean(io.sockets.adapter.rooms.get(userRoom)?.size);
    socket.join(userRoom);
    socket.join("session:" + socket.data.sessionId);

    if (!wasAlreadyOnline) {
        io.emit("presence:update", {
            userId: socket.data.userId,
            isOnline: true
        });
    }

    const sendTypingUpdate = async (payload, isTyping) => {
        try {
            const conversationId = payload?.conversationId;
            if (
                typeof conversationId !== "string" ||
                !socket.rooms.has(`conversation:${conversationId}`)
            ) {
                return;
            }

            const membership = await prisma.conversationMember.findFirst({
                where: {
                    conversationId,
                    userId: socket.data.userId,
                    leftAt: null
                },
                select: { id: true }
            });

            if (!membership) return;

            socket.to(`conversation:${conversationId}`).emit("typing:update", {
                conversationId,
                userId: socket.data.userId,
                isTyping
            });
        } catch (error) {
            console.log("Typing status error:", error);
        }
    };

    socket.on("typing:start", (payload) => sendTypingUpdate(payload, true));
    socket.on("typing:stop", (payload) => sendTypingUpdate(payload, false));

    socket.on("conversation:join", async (conversationId, acknowledge) => {
        const respond = typeof acknowledge === "function" ? acknowledge : () => {};
        try {
            if (typeof conversationId !== "string") {
                return respond({ error: "A conversation ID is required" });
            }

            const membership = await prisma.conversationMember.findFirst({
                where: {
                    conversationId,
                    userId: socket.data.userId,
                    leftAt: null
                },
                select: { id: true }
            });

            if (!membership) {
                return respond({ error: "You cannot join this conversation" });
            }

            await socket.join(`conversation:${conversationId}`);
            respond({ ok: true });
        } catch (error) {
            console.log("Join conversation error:", error);
            respond({ error: "Could not join this conversation" });
        }
    });

    socket.on("message:send", async (payload, acknowledge) => {
        const respond = typeof acknowledge === "function" ? acknowledge : () => {};
        try {
            const conversationId = payload?.conversationId;
            const content = typeof payload?.content === "string" ? payload.content.trim() : "";

            if (typeof conversationId !== "string" || content.length === 0) {
                return respond({ error: "Write a message before sending" });
            }
            if (content.length > 2000) {
                return respond({ error: "Messages must be 2,000 characters or less" });
            }

            if (!socket.rooms.has(`conversation:${conversationId}`)) {
                return respond({ error: "Join the conversation before sending a message" });
            }

            const membership = await prisma.conversationMember.findFirst({
                where: {
                    conversationId,
                    userId: socket.data.userId,
                    leftAt: null
                },
                select: { id: true }
            });

            if (!membership) {
                return respond({ error: "You cannot send messages to this conversation" });
            }

            const savedMessage = await prisma.message.create({
                data: {
                    conversationId,
                    senderId: socket.data.userId,
                    messageType: "TEXT",
                    content
                },
                select: {
                    id: true,
                    conversationId: true,
                    senderId: true,
                    content: true,
                    createdAt: true,
                    sender: {
                        select: {
                            id: true,
                            profile: {
                                select: {
                                    displayName: true,
                                    username: true
                                }
                            }
                        }
                    }
                }
            });

            const message = {
                id: savedMessage.id,
                conversationId: savedMessage.conversationId,
                senderId: savedMessage.senderId,
                content: savedMessage.content,
                createdAt: savedMessage.createdAt,
                sender: {
                    id: savedMessage.sender.id,
                    displayName: savedMessage.sender.profile?.displayName ?? "Unknown user",
                    username: savedMessage.sender.profile?.username ?? ""
                }
            };

            io.to(`conversation:${conversationId}`).emit("message:new", message);
            respond({ ok: true });
        } catch (error) {
            console.log("Send message error:", error);
            respond({ error: "Could not send your message" });
        }
    });

    socket.on("disconnecting", () => {
        const roomSize = io.sockets.adapter.rooms.get(userRoom)?.size ?? 0;
        if (roomSize <= 1) {
            io.emit("presence:update", {
                userId: socket.data.userId,
                isOnline: false
            });
        }
    });

    socket.on("disconnect", () => {
        console.log("A user disconnected:", socket.id);
    });
});

// Server port
const PORT = process.env.PORT || 8000;

// Connect to the database before starting the local server. Vercel invokes the
// exported HTTP server directly and supplies its own request handling.
connectDB()
    .then(() => {
        if (!process.env.VERCEL) {
            server.listen(PORT, () => {
                console.log("Server running on port " + PORT);
            });
        }
    })
    .catch((error) => {
        console.log("Database connection failed:", error);
    });

export default server;