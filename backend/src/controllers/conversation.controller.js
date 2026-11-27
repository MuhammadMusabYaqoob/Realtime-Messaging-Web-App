import { prisma } from "../db/db.js";

export const openDirectConversation = async (req, res) => {
    try {
        const otherUserId = req.body.userId;

        if (typeof otherUserId !== "string" || !otherUserId.trim()) {
            return res.status(400).json({
                message: "A user ID is required"
            });
        }

        if (otherUserId === req.user.id) {
            return res.status(400).json({
                message: "You cannot start a conversation with yourself"
            });
        }

        const otherUser = await prisma.user.findFirst({
            where: {
                id: otherUserId,
                accountStatus: "ACTIVE",
                deletedAt: null
            },
            select: {
                id: true,
                profile: {
                    select: {
                        displayName: true,
                        username: true
                    }
                }
            }
        });

        if (!otherUser || !otherUser.profile) {
            return res.status(404).json({
                message: "That user could not be found"
            });
        }

        // Sorting makes the pair key identical for either user's point of view.
        const directKey = [req.user.id, otherUser.id].sort().join(":");

        // The unique directKey lets the database reuse a chat instead of
        // creating a duplicate when the same pair opens it again.
        const conversation = await prisma.conversation.upsert({
            where: { directKey },
            update: {},
            create: {
                type: "DIRECT",
                directKey,
                createdById: req.user.id,
                members: {
                    create: [
                        { userId: req.user.id },
                        { userId: otherUser.id }
                    ]
                }
            },
            select: {
                id: true,
                type: true,
                createdAt: true
            }
        });

        return res.status(200).json({
            message: "Conversation opened successfully",
            conversation,
            participant: {
                id: otherUser.id,
                displayName: otherUser.profile.displayName,
                username: otherUser.profile.username
            }
        });
    } catch (error) {
        console.log("Open direct conversation error:", error);
        return res.status(500).json({
            message: "Something went wrong while opening the conversation"
        });
    }
};

export const getConversationMessages = async (req, res) => {
    try {
        const conversationId = req.params.conversationId;
        const membership = await prisma.conversationMember.findFirst({
            where: {
                conversationId,
                userId: req.user.id,
                leftAt: null
            },
            select: { id: true }
        });

        if (!membership) {
            return res.status(403).json({
                message: "You are not a member of this conversation"
            });
        }

        const newestMessages = await prisma.message.findMany({
            where: {
                conversationId,
                messageType: "TEXT"
            },
            orderBy: { createdAt: "desc" },
            take: 100,
            select: {
                id: true,
                conversationId: true,
                senderId: true,
                content: true,
                createdAt: true,
                deletedAt: true,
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

        const messages = newestMessages.reverse().map((message) => ({
            id: message.id,
            conversationId: message.conversationId,
            senderId: message.senderId,
            content: message.content,
            createdAt: message.createdAt,
            deletedAt: message.deletedAt,
            sender: {
                id: message.sender.id,
                displayName: message.sender.profile?.displayName ?? "Unknown user",
                username: message.sender.profile?.username ?? ""
            }
        }));

        return res.status(200).json({ messages });
    } catch (error) {
        console.log("Get conversation messages error:", error);
        return res.status(500).json({
            message: "Something went wrong while loading messages"
        });
    }
};

export const deleteMessage = async (req, res) => {
    try {
        const { conversationId, messageId } = req.params;
        const membership = await prisma.conversationMember.findFirst({
            where: {
                conversationId,
                userId: req.user.id,
                leftAt: null
            },
            select: { id: true }
        });

        if (!membership) {
            return res.status(403).json({
                message: "You are not a member of this conversation"
            });
        }

        const message = await prisma.message.findFirst({
            where: {
                id: messageId,
                conversationId,
                deletedAt: null
            },
            select: {
                id: true,
                senderId: true
            }
        });

        if (!message) {
            return res.status(404).json({
                message: "Message not found"
            });
        }

        if (message.senderId !== req.user.id) {
            return res.status(403).json({
                message: "You can only delete messages you sent"
            });
        }

        const deletedAt = new Date();
        await prisma.message.update({
            where: { id: message.id },
            data: {
                content: null,
                deletedAt
            }
        });

        const event = { conversationId, messageId, deletedAt };
        req.app.get("io")?.to("conversation:" + conversationId).emit("message:deleted", event);

        return res.status(200).json({
            message: "Message deleted",
            deletedMessage: event
        });
    } catch (error) {
        console.log("Delete message error:", error);
        return res.status(500).json({
            message: "Something went wrong while deleting the message"
        });
    }
};

export const deleteConversation = async (req, res) => {
    try {
        const { conversationId } = req.params;
        const conversation = await prisma.conversation.findFirst({
            where: {
                id: conversationId,
                type: "DIRECT",
                members: {
                    some: {
                        userId: req.user.id,
                        leftAt: null
                    }
                }
            },
            select: {
                id: true,
                members: {
                    select: { userId: true }
                }
            }
        });

        if (!conversation) {
            return res.status(404).json({
                message: "Conversation not found"
            });
        }

        // Conversation relations use cascading deletes, so its messages and
        // membership rows are removed together.
        await prisma.conversation.delete({
            where: { id: conversation.id }
        });

        const io = req.app.get("io");
        const event = { conversationId };
        if (io) {
            for (const member of conversation.members) {
                io.to("user:" + member.userId).emit("conversation:deleted", event);
            }
            io.in("conversation:" + conversationId).socketsLeave("conversation:" + conversationId);
        }

        return res.status(200).json({
            message: "Conversation deleted for both participants"
        });
    } catch (error) {
        console.log("Delete conversation error:", error);
        return res.status(500).json({
            message: "Something went wrong while deleting the conversation"
        });
    }
};

export const getRecentConversations = async (req, res) => {
    try {
        const memberships = await prisma.conversationMember.findMany({
            where: {
                userId: req.user.id,
                leftAt: null,
                conversation: {
                    is: { type: "DIRECT" }
                }
            },
            select: {
                conversation: {
                    select: {
                        id: true,
                        createdAt: true,
                        updatedAt: true,
                        members: {
                            where: {
                                userId: { not: req.user.id },
                                leftAt: null
                            },
                            take: 1,
                            select: {
                                user: {
                                    select: {
                                        id: true,
                                        email: true,
                                        profile: {
                                            select: {
                                                displayName: true,
                                                username: true
                                            }
                                        }
                                    }
                                }
                            }
                        },
                        messages: {
                            orderBy: { createdAt: "desc" },
                            take: 1,
                            select: {
                                id: true,
                                senderId: true,
                                content: true,
                                createdAt: true,
                                deletedAt: true
                            }
                        }
                    }
                }
            }
        });

        const io = req.app.get("io");
        const conversations = memberships
            .map(({ conversation }) => {
                const otherUser = conversation.members[0]?.user;
                if (!otherUser?.profile) return null;

                return {
                    id: conversation.id,
                    createdAt: conversation.createdAt,
                    participant: {
                        id: otherUser.id,
                        email: otherUser.email,
                        displayName: otherUser.profile.displayName,
                        username: otherUser.profile.username
                    },
                    lastMessage: conversation.messages[0] ?? null,
                    isOnline: Boolean(io?.sockets?.adapter?.rooms?.get("user:" + otherUser.id)?.size)
                };
            })
            .filter(Boolean)
            .sort((first, second) => {
                const firstDate = first.lastMessage?.createdAt ?? first.createdAt;
                const secondDate = second.lastMessage?.createdAt ?? second.createdAt;
                return new Date(secondDate) - new Date(firstDate);
            });

        return res.status(200).json({ conversations });
    } catch (error) {
        console.log("Get recent conversations error:", error);
        return res.status(500).json({
            message: "Something went wrong while loading recent conversations"
        });
    }
};
