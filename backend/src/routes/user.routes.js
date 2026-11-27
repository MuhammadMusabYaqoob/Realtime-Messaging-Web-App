import { Router } from "express";
import { registerUser, getUserProfile, loginUser, refreshAccessToken, logoutUser, searchUsers } from "../controllers/user.controller.js";
import { verifyJWT } from "../middlewares/auth.middleware.js";

const router = Router();

router.post("/register", registerUser);
router.post("/login", loginUser);
router.post("/logout", verifyJWT, logoutUser);
router.get("/profile", verifyJWT, getUserProfile);
router.get("/search", verifyJWT, searchUsers);
router.post("/refresh-token", refreshAccessToken);

export default router;
