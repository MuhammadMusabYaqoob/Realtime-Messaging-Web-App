
import jwt from "jsonwebtoken";
import { prisma } from "../db/db.js";

export const verifyJWT = async (req, res, next) => {
    try {
        // Get access token from cookie
        const token = req.cookies?.accessToken;

        if (!token) {
            return res.status(401).json({
                message: "Unauthorized request. Please login first."
            });
        }

        // Verify access token
        const decodedToken = jwt.verify(
            token,
            process.env.ACCESS_TOKEN_SECRET
        );

        // Find the login session
        const session = await prisma.session.findUnique({
            where: {
                id: decodedToken.sessionId
            }
        });

        // Validate session
        if (
            !session ||
            session.revokedAt ||
            session.expiresAt <= new Date() ||
            session.userId !== decodedToken.userId
        ) {
            return res.status(401).json({
                message: "Invalid or expired session. Please login again."
            });
        }

        // Find user
        const user = await prisma.user.findUnique({
            where: {
                id: decodedToken.userId
            },
            include: {
                profile: true
            }
        });

        if (!user) {
            return res.status(401).json({
                message: "Invalid access token"
            });
        }

        // Check account status
        if (user.accountStatus !== "ACTIVE") {
            return res.status(403).json({
                message: "Your account is not active"
            });
        }

        // Attach user to request
        req.user = user;
        req.sessionId = decodedToken.sessionId;

        // Continue to controller
        next();

    } catch (error) {
        console.log("Authentication error:", error);

        if (
            error instanceof jwt.JsonWebTokenError ||
            error instanceof jwt.TokenExpiredError
        ) {
            return res.status(401).json({
                message: "Invalid or expired access token"
            });
        }

        return res.status(500).json({
            message: "Something went wrong during authentication"
        });
    }
};
