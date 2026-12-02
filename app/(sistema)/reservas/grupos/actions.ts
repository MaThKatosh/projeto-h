"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import type { Db } from "@/lib/db-types";
import { verifySession } from "@/lib/auth/dal";
import type { Failure, SessionUser } from "@/lib/auth/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { publish } from "@/lib/realtime";
import { checkOut } from "@/lib/reservations/service";
import * as svc from "@/lib/groups/service";

export type GroupResult = { ok: boolean; error?: string; fieldErrors?: FieldErrors; id?: string; done?: number; problems?: string[] };

// Grupo grande mexe em muitos quartos: mais tempo que o normal.
const TX = { maxWait: 10_000, timeout: 60_000 };

async function run(fn: (db: Db, user: SessionUser) => Promise<{ ok: true; id?: string } | Failure>): Promise<GroupResult> {
  const { user } = await verifySession();
  try {
    const r = await getDb().$transaction((tx) => fn(tx, user), TX);
    if (!r.ok) return { ok: false, error: r.error, fieldErrors: r.fieldErrors };
    await publish({ type: "reservations.changed" });
    revalidatePath("/", "layout");
    return { ok: true, id: r.id };
  } catch (error) {
    if (error instanceof svc.GroupError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível concluir. Tente de novo." };
  }
}

export async function createGroupAction(input: unknown) {
  return run((db, u) => svc.createGroup(db, u, input));
}
export async function updateGroupAction(id: string, input: unknown) {
  return run((db, u) => svc.updateGroup(db, u, id, input));
}
export async function linkReservationAction(id: string, number: string) {
  return run((db, u) => svc.linkReservation(db, u, id, number));
}
export async function unlinkReservationAction(id: string, reservationId: string) {
  return run((db, u) => svc.unlinkReservation(db, u, id, reservationId));
}
export async function payGroupAction(id: string, input: unknown) {
  return run((db, u) => svc.payGroup(db, u, id, input));
}
export async function postGroupNightsAction(id: string) {
  return run((db, u) => svc.postGroupNights(db, u, id));
}
export async function billGroupAction(id: string, companyId: string, overLimit: boolean) {
  return run((db, u) => svc.billGroup(db, u, id, companyId, overLimit === true));
}
export async function cancelGroupAction(id: string, reason: string) {
  return run((db, u) => svc.cancelGroup(db, u, id, reason));
}

// Saída do grupo: um quarto por vez. O que não puder sair fica na lista.
export async function checkOutGroupAction(id: string): Promise<GroupResult> {
  const { user } = await verifySession();
  const db = getDb();
  const g = await svc.getGroup(db, String(id));
  if (!g) return { ok: false, error: "Grupo não encontrado." };
  const problems: string[] = [];
  let done = 0;
  for (const r of g.rooms.filter((x) => x.status === "HOSPEDADA")) {
    try {
      const o = await db.$transaction((tx) => checkOut(tx, user, r.id));
      if (!o.ok) {
        problems.push(`${r.roomNumber ?? r.number}: ${o.error}`);
        continue;
      }
      done++;
      for (const room of o.rooms) await publish({ type: "room.updated", room, by: user.fullName });
    } catch (error) {
      console.error(error);
      problems.push(`${r.roomNumber ?? r.number}: Não foi possível concluir. Tente de novo.`);
    }
  }
  if (done) await publish({ type: "reservations.changed" });
  revalidatePath("/", "layout");
  if (!done && !problems.length) return { ok: false, error: "Nenhum hóspede do grupo está na casa." };
  return { ok: true, done, problems };
}
