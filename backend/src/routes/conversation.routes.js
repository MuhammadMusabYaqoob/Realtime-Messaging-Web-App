import { Router } from "express";
import {
    openDirectConversation,
    getConversationMessages,
    getRecentConversations,
    deleteMessage,
    deleteConversation
} from "../controllers/conversation.controller.js";
import { verifyJWT } from "../middlewares/auth.middleware.js";

const router = Router();

router.post("/direct", verifyJWT, openDirectConversation);
router.get("/", verifyJWT, getRecentConversations);
router.delete("/:conversationId", verifyJWT, deleteConversation);
router.get("/:conversationId/messages", verifyJWT, getConversationMessages);
router.delete("/:conversationId/messages/:messageId", verifyJWT, deleteMessage);

export default router;
