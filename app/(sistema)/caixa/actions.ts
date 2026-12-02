"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import type { Db } from "@/lib/db-types";
import { verifySession } from "@/lib/auth/dal";
import type { Failure, SessionUser } from "@/lib/auth/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { isUuid } from "@/lib/text";
import * as svc from "@/lib/cash/service";

export type CashResult = { ok: boolean; error?: string; fieldErrors?: FieldErrors; id?: string };

async function run(fn: (db: Db, user: SessionUser) => Promise<{ ok: true; id?: string } | Failure>): Promise<CashResult> {
  const { user } = await verifySession();
  try {
    const r = await getDb().$transaction((tx) => fn(tx, user));
    if (!r.ok) return { ok: false, error: r.error, fieldErrors: r.fieldErrors };
    revalidatePath("/caixa", "layout");
    return { ok: true, id: r.id };
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Não foi possível concluir. Tente de novo." };
  }
}
const missing: CashResult = { ok: false, error: "Caixa não encontrado." };

export async function openShiftAction(input: unknown) {
  return run((db, u) => svc.openShift(db, u, input));
}
export async function moveCashAction(id: string, input: unknown) {
  return isUuid(id) ? run((db, u) => svc.moveCash(db, u, id, input)) : missing;
}
export async function closeShiftAction(id: string, input: unknown) {
  return isUuid(id) ? run((db, u) => svc.closeShift(db, u, id, input)) : missing;
}
