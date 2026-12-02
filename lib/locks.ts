import type { Db } from "@/lib/db-types";

// Filas por conta: duas pessoas mexendo na MESMA conta (ou comanda) ao mesmo
// tempo entram uma depois da outra. A segunda só lê o saldo depois que a
// primeira gravou. A fila acaba sozinha no fim da transação — por isso só
// funciona dentro de uma ($transaction).
// Quem precisa das duas pega SEMPRE comanda → conta (evita travamento mútuo).

export async function lockFolio(db: Db, reservationId: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"folio:" + reservationId}))`;
}

export async function lockComanda(db: Db, comandaId: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"comanda:" + comandaId}))`;
}

// A tela mostrava um saldo e, no meio tempo, outro aparelho mudou a conta.
export const STALE_BALANCE = "A conta mudou em outro aparelho. Nada foi registrado agora: confira se este pagamento já foi lançado.";
