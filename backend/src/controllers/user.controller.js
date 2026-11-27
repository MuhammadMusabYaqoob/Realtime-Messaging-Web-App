import { prisma } from "../db/db.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

export const registerUser = async (req, res) => {
    try {
        const displayName = req.body.displayName?.trim();
        const username = req.body.username?.trim().toLowerCase();
        const email = req.body.email?.trim().toLowerCase();
        const password = req.body.password;

        if (!displayName || !username || !email || !password) {
            return res.status(400).json({
                message: "All fields are required"
            });
        }
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({
                message: "Please provide a valid email address"
            });
        }
        if (password.length < 8) {
            return res.status(400).json({
                message: "Password must be at least 8 characters long"
            });
        }
        // validate if user exist
        const existingUser = await prisma.user.findUnique({
            where: {
                email
                // or
                // email: email
            }
        });
        if (existingUser) {
            return res.status(409).json({
                message: "Email already exists"
            });
        }

        const existingProfile = await prisma.userProfile.findUnique({
            where: {
                username
            }
        });
        if (existingProfile) {
            return res.status(409).json({
                message: "Username already exists"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        // now creating user
        const user = await prisma.user.create({
            data: {
                email,
                passwordHash: hashedPassword,
                profile: {
                    create: {
                        displayName,
                        username
                    }
                }
            },
            include: {
                profile: true
            }
        });
        // after that send response
        return res.status(201).json({
            message: "User registered successfully",
            user: {
                id: user.id,
                username: user.profile.username,
                email: user.email,
                displayName: user.profile.displayName
            }
        });
    } catch (error) {
        console.log("Registration error:", error);

        if (error.code === "P2002") {
            return res.status(409).json({
                message: "Email or username already exists"
            });
        }

        return res.status(500).json({
            message: "Something went wrong during registration"
        });
    }
};




export const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Normalize email
        const normalizedEmail = email?.trim().toLowerCase();

        // Validate input
        if (!normalizedEmail || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        // Find user by email
        const user = await prisma.user.findUnique({
            where: {
                email: normalizedEmail
            }
        });

        if (!user) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        // Compare entered password with stored hash
        const isPasswordValid = await bcrypt.compare(
            password,
            user.passwordHash
        );

        if (!isPasswordValid) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        // Check account status
        if (user.accountStatus !== "ACTIVE") {
            return res.status(403).json({
                message: "Your account is not active"
            });
        }

        // Generate session ID
        const sessionId = crypto.randomUUID();

        // Generate refresh token
        const refreshToken = jwt.sign(
            {
                userId: user.id,
                sessionId: sessionId
            },
            process.env.REFRESH_TOKEN_SECRET,
            {
                expiresIn: process.env.REFRESH_TOKEN_EXPIRY
            }
        );

        // Hash refresh token
        const refreshTokenHash = crypto
            .createHash("sha256")
            .update(refreshToken)
            .digest("hex");

        // Calculate session expiry (10 days)
        const sessionExpiry = new Date(
            Date.now() + 10 * 24 * 60 * 60 * 1000
        );

        // Store session in PostgreSQL
        const session = await prisma.session.create({
            data: {
                id: sessionId,
                userId: user.id,
                refreshTokenHash,
                expiresAt: sessionExpiry
            }
        });

        // Generate access token with session ID
        const accessToken = jwt.sign(
            {
                userId: user.id,
                sessionId: session.id
            },
            process.env.ACCESS_TOKEN_SECRET,
            {
                expiresIn: process.env.ACCESS_TOKEN_EXPIRY
            }
        );

        // Store tokens in HTTP-only cookies
        res.cookie("accessToken", accessToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        res.cookie("refreshToken", refreshToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        // Send successful response
        return res.status(200).json({
            message: "Login successful",
            user: {
                id: user.id,
                email: user.email
            }
        });

    } catch (error) {
        console.log("Login error:", error);

        return res.status(500).json({
            message: "Something went wrong during login"
        });
    }
};



export const logoutUser = async (req, res) => {
    try {
        const incomingRefreshToken = req.cookies?.refreshToken;

        // Revoke refresh-token session in database
        if (incomingRefreshToken) {
            const refreshTokenHash = crypto
                .createHash("sha256")
                .update(incomingRefreshToken)
                .digest("hex");

            await prisma.session.updateMany({
                where: {
                    refreshTokenHash,
                    userId: req.user.id,
                    revokedAt: null
                },
                data: {
                    revokedAt: new Date()
                }
            });
        }

        // End every live socket opened by this login session, including other tabs.
        const io = req.app.get("io");
        const sessionRoom = "session:" + req.sessionId;
        if (io) {
            io.to(sessionRoom).emit("auth:logout");
            io.in(sessionRoom).disconnectSockets(true);
        }

        // Clear authentication cookies
        res.clearCookie("accessToken", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        res.clearCookie("refreshToken", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        return res.status(200).json({
            message: "Logout successful"
        });

    } catch (error) {
        console.log("Logout error:", error);

        return res.status(500).json({
            message: "Something went wrong during logout"
        });
    }
};


export const getUserProfile = async (req, res) => {
    return res.status(200).json({
        message: "User profile fetched successfully",
        user: {
            id: req.user.id,
            email: req.user.email,
            displayName: req.user.profile.displayName,
            username: req.user.profile.username
        }
    });
};

// Search for active users by display name, username, or email.
export const searchUsers = async (req, res) => {
    try {
        const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

        if (!query || query.length < 2) {
            return res.status(200).json({ users: [] });
        }

        const users = await prisma.user.findMany({
            where: {
                id: { not: req.user.id },
                accountStatus: "ACTIVE",
                deletedAt: null,
                OR: [
                    {
                        email: {
                            contains: query,
                            mode: "insensitive"
                        }
                    },
                    {
                        profile: {
                            is: {
                                OR: [
                                    {
                                        displayName: {
                                            contains: query,
                                            mode: "insensitive"
                                        }
                                    },
                                    {
                                        username: {
                                            contains: query,
                                            mode: "insensitive"
                                        }
                                    }
                                ]
                            }
                        }
                    }
                ]
            },
            select: {
                id: true,
                email: true,
                profile: {
                    select: {
                        displayName: true,
                        username: true,
                        profilePicture: true
                    }
                }
            },
            take: 20,
            orderBy: { createdAt: "desc" }
        });

        const io = req.app.get("io");

        return res.status(200).json({
            users: users.map((user) => ({
                id: user.id,
                email: user.email,
                displayName: user.profile?.displayName ?? "Unknown user",
                username: user.profile?.username ?? "",
                profilePicture: user.profile?.profilePicture ?? null,
                isOnline: Boolean(io?.sockets?.adapter?.rooms?.get("user:" + user.id)?.size)
            }))
        });
    } catch (error) {
        console.log("User search error:", error);
        return res.status(500).json({
            message: "Something went wrong while searching for users"
        });
    }
};



export const refreshAccessToken = async (req, res) => {
    try {
        // 1. Get refresh token from cookie
        const incomingRefreshToken = req.cookies?.refreshToken;

        if (!incomingRefreshToken) {
            return res.status(401).json({
                message: "Unauthorized request. Please login again."
            });
        }

        // 2. Verify refresh token
        const decodedToken = jwt.verify(
            incomingRefreshToken,
            process.env.REFRESH_TOKEN_SECRET
        );

        // 3. Hash incoming refresh token
        const incomingTokenHash = crypto
            .createHash("sha256")
            .update(incomingRefreshToken)
            .digest("hex");

        // 4. Find existing session
        const session = await prisma.session.findUnique({
            where: {
                id: decodedToken.sessionId
            }
        });

        // 5. Validate existing session
        if (
            !session ||
            session.userId !== decodedToken.userId ||
            session.refreshTokenHash !== incomingTokenHash ||
            session.revokedAt ||
            session.expiresAt <= new Date()
        ) {
            return res.status(401).json({
                message: "Invalid or expired refresh token. Please login again."
            });
        }

        // 6. Find user
        const user = await prisma.user.findUnique({
            where: {
                id: decodedToken.userId
            }
        });

        if (!user) {
            return res.status(401).json({
                message: "Invalid refresh token"
            });
        }

        // 7. Check account status
        if (user.accountStatus !== "ACTIVE") {
            return res.status(403).json({
                message: "Your account is not active"
            });
        }

        // 8. Generate new session ID
        const newSessionId = crypto.randomUUID();

        // 9. Generate new refresh token
        const newRefreshToken = jwt.sign(
            {
                userId: user.id,
                sessionId: newSessionId
            },
            process.env.REFRESH_TOKEN_SECRET,
            {
                expiresIn: process.env.REFRESH_TOKEN_EXPIRY
            }
        );

        // 10. Hash new refresh token
        const newRefreshTokenHash = crypto
            .createHash("sha256")
            .update(newRefreshToken)
            .digest("hex");

        // 11. Calculate new session expiry
        const newSessionExpiry = new Date(
            Date.now() + 10 * 24 * 60 * 60 * 1000
        );

        // 12. Revoke old session and create new session
        const rotationResult = await prisma.$transaction(async (tx) => {

            const revokedSession = await tx.session.updateMany({
                where: {
                    id: session.id,
                    userId: user.id,
                    refreshTokenHash: incomingTokenHash,
                    revokedAt: null,
                    expiresAt: {
                        gt: new Date()
                    }
                },
                data: {
                    revokedAt: new Date()
                }
            });

            // Prevent reuse of an already revoked token
            if (revokedSession.count !== 1) {
                return false;
            }

            // Create replacement session
            await tx.session.create({
                data: {
                    id: newSessionId,
                    userId: user.id,
                    refreshTokenHash: newRefreshTokenHash,
                    expiresAt: newSessionExpiry
                }
            });

            return true;
        });

        if (!rotationResult) {
            return res.status(401).json({
                message: "Refresh token has already been used or revoked. Please login again."
            });
        }

        // A rotated session must not leave its old live sockets connected.
        req.app.get("io")?.in("session:" + session.id).disconnectSockets(true);

        // 13. Generate new access token
        const newAccessToken = jwt.sign(
            {
                userId: user.id,
                sessionId: newSessionId
            },
            process.env.ACCESS_TOKEN_SECRET,
            {
                expiresIn: process.env.ACCESS_TOKEN_EXPIRY
            }
        );

        // 14. Set new access-token cookie
        res.cookie("accessToken", newAccessToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        // 15. Set new refresh-token cookie
        res.cookie("refreshToken", newRefreshToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        // 16. Send response
        return res.status(200).json({
            message: "Access and refresh tokens refreshed successfully"
        });

    } catch (error) {
        console.log("Refresh token error:", error);

        if (
            error instanceof jwt.JsonWebTokenError ||
            error instanceof jwt.TokenExpiredError
        ) {
            return res.status(401).json({
                message: "Invalid or expired refresh token. Please login again."
            });
        }

        return res.status(500).json({
            message: "Something went wrong while refreshing token"
        });
    }
};

