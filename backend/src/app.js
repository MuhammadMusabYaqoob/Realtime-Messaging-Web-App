import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import "dotenv/config";
import path from "node:path";
import userRoutes from './routes/user.routes.js'
import conversationRoutes from "./routes/conversation.routes.js";

export const app = express();

app.use(cors({origin: process.env.CORS_ORIGIN,credentials: true}))
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.resolve("public")));
app.use(cookieParser());




app.use("/api/v1/users", userRoutes);
app.use("/api/v1/conversations", conversationRoutes);
