import { PrismaPg } from "@prisma/adapter-pg";

import { env } from "../config/env.js";

import { PrismaClient } from "../generated/prisma/client.js";

export function connectDatabase(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export const prisma = connectDatabase(env.DATABASE_URL);