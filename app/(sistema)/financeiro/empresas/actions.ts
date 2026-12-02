"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import type { Db } from "@/lib/db-types";
import { verifySession } from "@/lib/auth/dal";
import type { Failure, SessionUser } from "@/lib/auth/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { publish } from "@/lib/realtime";
import * as svc from "@/lib/billing/service";

export type BillingResult = { ok: boolean; error?: string; fieldErrors?: FieldErrors; id?: string };

async function run(fn: (db: Db, user: SessionUser) => Promise<{ ok: true; id?: string } | Failure>): Promise<BillingResult> {
  const { user } = await verifySession();
  try {
    const r = await getDb().$transaction((tx) => fn(tx, user));
    if (!r.ok) return { ok: false, error: r.error, fieldErrors: r.fieldErrors };
    await publish({ type: "reservations.changed" });
    revalidatePath("/financeiro", "layout");
    return { ok: true, id: r.id };
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Não foi possível concluir. Tente de novo." };
  }
}

export async function saveCompanyAction(id: string | null, input: unknown) {
  return run((db, u) => svc.saveCompany(db, u, id, input));
}

export async function createInvoiceAction(companyId: string, input: unknown) {
  return run((db, u) => svc.createInvoice(db, u, companyId, input));
}

export async function receiveInvoiceAction(id: string, input: unknown) {
  return run((db, u) => svc.receiveInvoice(db, u, id, input));
}

export async function reverseInvoicePaymentAction(paymentId: string, reason: string) {
  return run((db, u) => svc.reverseInvoicePayment(db, u, paymentId, reason));
}

export async function closeInvoiceAction(id: string, how: "CANCELADA" | "BAIXADA", reason: string) {
  return run((db, u) => svc.closeInvoice(db, u, id, how, reason));
}
