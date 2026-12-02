import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";

// ================================================================
// CLIENTE DO BANCO (somente servidor)
// ================================================================
//
// Uma única instância por processo. Em desenvolvimento o Next recarrega
// módulos a cada edição; guardar no globalThis evita abrir um pool novo
// a cada recarga.

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL não definida. Copie .env.example para .env.");
  }
  return url;
}

export function getDb(): PrismaClient {
  globalForPrisma.prisma ??= new PrismaClient({
    // Hora de pico: espera a vez em vez de dar erro (padrão: 10 conexões e 2 s).
    adapter: new PrismaPg({ connectionString: databaseUrl(), max: 20 }),
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
  return globalForPrisma.prisma;
}
