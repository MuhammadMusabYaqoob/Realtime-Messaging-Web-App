
import "dotenv/config";
import { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaPg } from "@prisma/adapter-pg";

const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL
});

export const prisma = new PrismaClient({
    adapter
});

export const connectDB = async () => {
    try {
        await prisma.$connect();

        console.log("PostgreSQL Connected Successfully 🚀");
    } catch (error) {
        console.log("PostgreSQL connection FAILED", error);
        throw error;
    }
};
