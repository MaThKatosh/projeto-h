// Deixa o banco pronto: aplica as atualizações que faltam (mesma tabela de
// controle do Prisma) e cria o administrador na primeira vez.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { hashPassword } from "../../../lib/auth/password";

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (
    id VARCHAR(36) PRIMARY KEY, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ, migration_name VARCHAR(255) NOT NULL,
    logs TEXT, rolled_back_at TIMESTAMPTZ, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`);
  const done = new Set<string>((await db.query(`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows.map((r) => r.migration_name));
  const dir = path.join(__dirname, "migrations");
  const all = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  if ([...done].some((n) => !all.includes(n))) throw new Error("VERSAO_ANTIGA: Este banco já foi usado por uma versão mais nova do programa. Instale a versão mais nova.");
  for (const name of all) {
    if (done.has(name)) continue;
    const sql = fs.readFileSync(path.join(dir, name, "migration.sql"), "utf8");
    const sum = createHash("sha256").update(sql).digest("hex");
    // Atualização e registro numa chamada só = tudo ou nada.
    await db.query(`${sql}\n;INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ('${randomUUID()}', '${sum}', now(), '${name}', 1);`);
    console.log("atualização aplicada:", name);
  }
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM "User" WHERE role = 'ADMIN'`);
  const password = process.env.ADMIN_PASSWORD;
  if (rows[0].n === 0) {
    if (!password || password.length < 8) throw new Error("SEM_SENHA");
    await db.query(`INSERT INTO "User" (id, username, "fullName", role, "passwordHash", "updatedAt") VALUES ($1, 'admin', 'Administrador', 'ADMIN', $2, now())`, [randomUUID(), await hashPassword(password)]);
  }
  await db.end();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
