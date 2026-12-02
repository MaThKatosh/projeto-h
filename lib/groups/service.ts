import { z } from "zod";
import type { Db } from "@/lib/db-types";
import type { Failure, SessionUser } from "@/lib/auth/service";
import { fieldErrors } from "@/lib/auth/validation";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { toDateStr } from "@/lib/dates";
import { centsToInput, formatBRL } from "@/lib/money";
import { lockFolio, STALE_BALANCE } from "@/lib/locks";
import { addPayment, groupBalances, lockedEntryIds, postPendingNights } from "@/lib/folio/service";
import { paymentSchema } from "@/lib/folio/rules";
import { billToCompany } from "@/lib/billing/service";
import { cancelReservation, createReservation } from "@/lib/reservations/service";
import { isUuid } from "@/lib/text";
import { groupInfoSchema, groupSchema, roomDue, splitPayment } from "@/lib/groups/rules";

// ================================================================
// RESERVAS DE GRUPO
// Vários quartos criados, pagos, faturados e cancelados de uma vez. Cada
// quarto continua com a própria conta (nada muda nas regras dela).
// Quem mexe em várias contas trava TODAS, em ordem de id, antes de começar.
// Regra que falha no meio lança erro: a transação inteira volta atrás.
// ================================================================

type Result<T = object> = ({ ok: true } & T) | Failure;
const bad = (error: string): Failure => ({ ok: false, error });
const REVIEW = "Revise os campos destacados.";

export class GroupError extends Error {}
function must<T extends { ok: true }>(r: T | Failure, where: string): T {
  if (r.ok) return r;
  const field = r.fieldErrors ? Object.values(r.fieldErrors).flat()[0] : null;
  throw new GroupError(`${where}: ${field ?? r.error}`);
}
const denied = (a: SessionUser) => (can(a.role, "reservations.manage") ? null : bad("Seu cargo não pode mexer em reservas."));

export async function createGroup(db: Db, actor: SessionUser, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(actor);
  if (no) return no;
  const parsed = groupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const d = parsed.data;
  const plan = await db.ratePlan.findFirst({ where: { id: d.ratePlanId, active: true } });
  if (!plan) return { ok: false, error: REVIEW, fieldErrors: { ratePlanId: ["Escolha a tarifa."] } };
  const g = await db.reservationGroup.create({
    data: { name: d.name, contactName: d.contactName, contactPhone: d.contactPhone, notes: d.notes, createdById: actor.id },
    select: { id: true, number: true },
  });
  // mesma ordem sempre: dois grupos ao mesmo tempo não se travam
  const rooms = [...d.rooms].sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId));
  let n = 0;
  for (const r of rooms) {
    for (let k = 0; k < r.quantity; k++) {
      n++;
      const created = must(
        await createReservation(db, actor, {
          guest: { fullName: d.names[n - 1] ?? `${d.name} ${n}`, phone: d.contactPhone ?? undefined },
          stay: {
            checkIn: d.checkIn, checkOut: d.checkOut, adults: d.adults, children: 0, roomTypeId: r.roomTypeId, ratePlanId: plan.id, daily: centsToInput(r.daily),
            breakfast: plan.includesBreakfast, chargeIss: plan.chargeIss, issIncluded: plan.issIncluded, issPercent: plan.issBasisPoints / 100, source: d.source,
          },
        }),
        `Quarto ${n}`
      );
      await db.reservation.update({ where: { id: created.id }, data: { groupId: g.id } });
    }
  }
  await audit(db, "group.created", { userId: actor.id, metadata: { id: g.id, number: g.number, name: d.name, rooms: n } });
  return { ok: true, id: g.id };
}

export async function updateGroup(db: Db, actor: SessionUser, id: string, input: unknown): Promise<Result> {
  const no = denied(actor);
  if (no) return no;
  const parsed = groupInfoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  if (!isUuid(id) || !(await db.reservationGroup.findUnique({ where: { id }, select: { id: true } }))) return bad("Grupo não encontrado.");
  await db.reservationGroup.update({ where: { id }, data: parsed.data });
  return { ok: true };
}

export async function linkReservation(db: Db, actor: SessionUser, id: string, number: unknown): Promise<Result> {
  const no = denied(actor);
  if (no) return no;
  const n = z.coerce.number().int().min(1).max(2_000_000_000).safeParse(number);
  const g = isUuid(id) ? await db.reservationGroup.findUnique({ where: { id }, select: { name: true } }) : null;
  const r = n.success ? await db.reservation.findUnique({ where: { number: n.data }, select: { id: true, groupId: true, status: true } }) : null;
  if (!g) return bad("Grupo não encontrado.");
  if (!r) return bad("Reserva não encontrada.");
  if (r.groupId) return bad(r.groupId === id ? "Esta reserva já está no grupo." : "Esta reserva já está em outro grupo.");
  if (r.status !== "CONFIRMADA" && r.status !== "HOSPEDADA") return bad("Esta reserva já foi encerrada.");
  await db.reservation.update({ where: { id: r.id }, data: { groupId: id } });
  await db.reservationEvent.create({ data: { reservationId: r.id, userId: actor.id, type: "grupo", message: g.name } });
  return { ok: true };
}

export async function unlinkReservation(db: Db, actor: SessionUser, id: string, reservationId: string): Promise<Result> {
  const no = denied(actor);
  if (no) return no;
  if (!isUuid(id) || !isUuid(reservationId)) return bad("Reserva não encontrada.");
  const r = await db.reservation.updateMany({ where: { id: reservationId, groupId: id }, data: { groupId: null } });
  if (!r.count) return bad("Reserva não encontrada.");
  await db.reservationEvent.create({ data: { reservationId, userId: actor.id, type: "grupo", message: "Saiu do grupo" } });
  return { ok: true };
}

// ---------------------------------------------------------------- consulta

export async function listGroups(db: Db) {
  const rows = await db.reservationGroup.findMany({
    orderBy: { number: "desc" },
    take: 100,
    select: { id: true, number: true, name: true, contactName: true, reservations: { select: { status: true, checkIn: true, checkOut: true } } },
  });
  return rows.map((g) => {
    const live = g.reservations.filter((r) => r.status !== "CANCELADA" && r.status !== "NO_SHOW");
    const days = live.flatMap((r) => [toDateStr(r.checkIn), toDateStr(r.checkOut)]).sort();
    return {
      id: g.id,
      number: g.number,
      name: g.name,
      contactName: g.contactName,
      rooms: live.length,
      waiting: live.filter((r) => r.status === "CONFIRMADA").length,
      inHouse: live.filter((r) => r.status === "HOSPEDADA").length,
      from: days[0] ?? null,
      to: days.at(-1) ?? null,
    };
  });
}

export async function getGroup(db: Db, id: string) {
  const g = isUuid(id)
    ? await db.reservationGroup.findUnique({
        where: { id },
        include: {
          reservations: {
            orderBy: { number: "asc" },
            select: { id: true, number: true, status: true, checkIn: true, checkOut: true, dailyCents: true, guest: { select: { fullName: true } }, roomType: { select: { name: true } }, room: { select: { number: true } } },
          },
        },
      })
    : null;
  if (!g) return null;
  const money = await groupBalances(db, g.reservations.map((r) => r.id));
  const rooms = g.reservations.map((r) => {
    const m = money.get(r.id)!;
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      guestName: r.guest.fullName,
      typeName: r.roomType.name,
      roomNumber: r.room?.number ?? null,
      checkIn: toDateStr(r.checkIn),
      checkOut: toDateStr(r.checkOut),
      dailyCents: r.dailyCents,
      charges: m.charges,
      paid: m.payments,
      balance: m.balance,
      forecast: m.forecast,
    };
  });
  const open = rooms.filter((r) => r.status === "CONFIRMADA" || r.status === "HOSPEDADA");
  return {
    id: g.id,
    number: g.number,
    name: g.name,
    contactName: g.contactName,
    contactPhone: g.contactPhone,
    notes: g.notes,
    rooms,
    due: open.reduce((t, r) => t + roomDue(r), 0),
    totals: {
      charges: rooms.reduce((t, r) => t + r.charges, 0),
      forecast: rooms.reduce((t, r) => t + r.forecast, 0),
      paid: rooms.reduce((t, r) => t + r.paid, 0),
    },
  };
}
export type GroupView = NonNullable<Awaited<ReturnType<typeof getGroup>>>;

// ---------------------------------------------------------------- ações no grupo todo

async function lockAll(db: Db, id: string, statuses: ("CONFIRMADA" | "HOSPEDADA")[]) {
  const ids = (await db.reservation.findMany({ where: { groupId: id, status: { in: statuses } }, orderBy: { id: "asc" }, select: { id: true } })).map((r) => r.id);
  for (const r of ids) await lockFolio(db, r);
  // relê depois de travar (alguém pode ter feito check-out no meio)
  return getGroup(db, id);
}

export async function payGroup(db: Db, actor: SessionUser, id: string, input: unknown): Promise<Result> {
  if (!can(actor.role, "finance.post")) return bad("Seu cargo não pode receber pagamentos.");
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const { amount, expectedBalance, method, reference, cardBrand, installments } = parsed.data;
  const g = await lockAll(db, id, ["CONFIRMADA", "HOSPEDADA"]);
  if (!g) return bad("Grupo não encontrado.");
  if (expectedBalance !== undefined && expectedBalance !== g.due) return bad(STALE_BALANCE);
  if (amount > g.due) return bad(`O valor passa do que falta (${formatBRL(g.due)}).`);
  const { parts, left } = splitPayment(amount, g.rooms.filter((r) => r.status === "CONFIRMADA" || r.status === "HOSPEDADA"));
  if (left !== 0) return bad(STALE_BALANCE);
  for (const p of parts) {
    const r = g.rooms.find((x) => x.id === p.id)!;
    must(
      await addPayment(db, actor, p.id, { method, amount: centsToInput(p.cents), reference: reference ?? `Grupo nº ${g.number}`, installments, cardBrand: cardBrand ?? undefined }),
      `Reserva nº ${r.number}`
    );
  }
  await audit(db, "group.payment", { userId: actor.id, metadata: { id, number: g.number, amount, method, rooms: parts.length } });
  return { ok: true };
}

// Fecha as diárias de todos os hospedados (para o check-out do grupo).
export async function postGroupNights(db: Db, actor: SessionUser, id: string): Promise<Result> {
  if (!can(actor.role, "finance.post")) return bad("Seu cargo não pode fazer lançamentos na conta.");
  const g = await lockAll(db, id, ["HOSPEDADA"]);
  if (!g) return bad("Grupo não encontrado.");
  let count = 0;
  for (const r of g.rooms.filter((x) => x.status === "HOSPEDADA")) {
    const p = await postPendingNights(db, actor, r.id, true);
    if (p.ok) count += p.count;
  }
  return count ? { ok: true } : bad("Não há diárias pendentes.");
}

// A empresa paga o que está na conta de todos os hospedados.
export async function billGroup(db: Db, actor: SessionUser, id: string, companyId: unknown, overLimit: boolean): Promise<Result> {
  if (!can(actor.role, "finance.post")) return bad("Seu cargo não pode fazer lançamentos na conta.");
  if (typeof companyId !== "string" || !isUuid(companyId)) return bad("Escolha a empresa.");
  const g = await lockAll(db, id, ["HOSPEDADA"]);
  if (!g) return bad("Grupo não encontrado.");
  const rooms = g.rooms.filter((r) => r.status === "HOSPEDADA" && r.balance > 0);
  if (!rooms.length) return bad("Nenhum hóspede do grupo na casa tem valor a pagar. Lance as diárias antes.");
  let done = 0;
  for (const r of rooms) {
    const locked = await lockedEntryIds(db, r.id);
    const entries = await db.folioEntry.findMany({
      where: { reservationId: r.id, kind: "COBRANCA", reversalOfId: null, reversedAt: null, amountCents: { gt: 0 }, id: { notIn: locked } },
      select: { id: true },
    });
    if (!entries.length) continue;
    must(await billToCompany(db, actor, r.id, { companyId, entryIds: entries.map((x) => x.id), note: `Grupo ${g.name}`.slice(0, 80), overLimit }), `Reserva nº ${r.number}`);
    done++;
  }
  if (!done) return bad("Nenhum hóspede do grupo na casa tem valor a pagar. Lance as diárias antes.");
  await audit(db, "group.billed", { userId: actor.id, metadata: { id, number: g.number, companyId, rooms: done } });
  return { ok: true };
}

// Cancela todos os quartos que ainda não chegaram. Ou todos, ou nenhum.
export async function cancelGroup(db: Db, actor: SessionUser, id: string, reason: unknown): Promise<Result> {
  const no = denied(actor);
  if (no) return no;
  const g = await lockAll(db, id, ["CONFIRMADA"]);
  if (!g) return bad("Grupo não encontrado.");
  const rooms = g.rooms.filter((r) => r.status === "CONFIRMADA");
  if (!rooms.length) return bad("Não há quarto aguardando chegada neste grupo.");
  for (const r of rooms) must(await cancelReservation(db, actor, r.id, reason), `Reserva nº ${r.number}`);
  await audit(db, "group.canceled", { userId: actor.id, metadata: { id, number: g.number, rooms: rooms.length } });
  return { ok: true };
}
