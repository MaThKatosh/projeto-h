import type { Db } from "@/lib/db-types";
import type { Failure, SessionUser } from "@/lib/auth/service";
import { fieldErrors } from "@/lib/auth/validation";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { fromDateStr, type DateStr } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { getBusinessDate } from "@/lib/hotel-date";
import { METHODS, type Method } from "@/lib/folio/rules";
import { closeSchema, expectedCash, moveSchema, openSchema } from "@/lib/cash/rules";

// ================================================================
// CAIXA POR TURNO
// O recebimento é ligado ao caixa aberto de quem registrou por um gatilho
// do banco (vale para quarto, restaurante, pendentes e faturas).
// ================================================================

type Result<T = object> = ({ ok: true } & T) | Failure;
const bad = (error: string): Failure => ({ ok: false, error });
const REVIEW = "Revise os campos destacados.";

// Trava o caixa: recebimento que está entrando termina antes; o próximo já
// encontra o caixa fechado. Assim nenhum valor se perde no fechamento.
async function lockShift(db: Db, id: string) {
  await db.$executeRaw`SELECT 1 FROM "CashShift" WHERE id = ${id}::uuid FOR UPDATE`;
}

const openOf = (db: Db, userId: string) => db.cashShift.findFirst({ where: { userId, closedAt: null }, select: { id: true } });

export async function openShift(db: Db, actor: SessionUser, input: unknown): Promise<Result<{ id: string }>> {
  if (!can(actor.role, "cash.use")) return bad("Seu cargo não usa caixa.");
  const parsed = openSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"cash:" + actor.id}))`;
  if (await openOf(db, actor.id)) return bad("Você já tem um caixa aberto.");
  const s = await db.cashShift.create({
    data: { userId: actor.id, openingCents: parsed.data.opening, openedDay: fromDateStr(await getBusinessDate(db)) },
    select: { id: true },
  });
  await audit(db, "cash.open", { userId: actor.id, metadata: { id: s.id, opening: parsed.data.opening } });
  return { ok: true, id: s.id };
}

async function ownOpen(db: Db, actor: SessionUser, id: string) {
  await lockShift(db, id);
  const s = await db.cashShift.findUnique({ where: { id }, select: { userId: true, closedAt: true, number: true } });
  if (!s || (s.userId !== actor.id && !can(actor.role, "cash.manage"))) return "Caixa não encontrado.";
  if (!can(actor.role, "cash.use")) return "Seu cargo não usa caixa.";
  return s.closedAt ? "Este caixa já foi fechado." : null;
}

export async function moveCash(db: Db, actor: SessionUser, id: string, input: unknown): Promise<Result> {
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const no = await ownOpen(db, actor, id);
  if (no) return bad(no);
  const { kind, amount, reason } = parsed.data;
  if (kind === "SAIDA") {
    const { cash } = await shiftTotals(db, id);
    if (amount > cash.expected) {
      // não revela quanto há na gaveta: a conferência é sem ver o esperado
      return bad("A retirada é maior que o dinheiro registrado neste caixa.");
    }
  }
  await db.cashMovement.create({ data: { shiftId: id, kind, amountCents: amount, reason, createdById: actor.id } });
  await audit(db, "cash.move", { userId: actor.id, metadata: { id, kind, amount, reason } });
  return { ok: true };
}

export async function closeShift(db: Db, actor: SessionUser, id: string, input: unknown): Promise<Result<{ id: string }>> {
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const no = await ownOpen(db, actor, id);
  if (no) return bad(no);
  const { counted, note } = parsed.data;
  const { cash } = await shiftTotals(db, id);
  await db.cashShift.update({
    where: { id },
    data: { closedAt: new Date(), closedDay: fromDateStr(await getBusinessDate(db)), closedById: actor.id, countedCents: counted, expectedCents: cash.expected, note },
  });
  await audit(db, "cash.close", { userId: actor.id, metadata: { id, counted, expected: cash.expected, difference: counted - cash.expected, text: formatBRL(counted - cash.expected) } });
  return { ok: true, id };
}

// ---------------------------------------------------------------- consulta

async function shiftTotals(db: Db, id: string) {
  const s = await db.cashShift.findUniqueOrThrow({ where: { id }, select: { openingCents: true, movements: { select: { kind: true, amountCents: true } } } });
  const where = { cashShiftId: id };
  const [folio, pos, pending, invoices] = await Promise.all([
    db.folioEntry.groupBy({ by: ["method"], where, _sum: { amountCents: true } }),
    db.posPayment.groupBy({ by: ["method"], where, _sum: { amountCents: true } }),
    db.pendingPayment.groupBy({ by: ["method"], where, _sum: { amountCents: true } }),
    db.invoicePayment.groupBy({ by: ["method"], where, _sum: { amountCents: true } }),
  ]);
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<Method, number>;
  for (const r of [...folio, ...pos, ...pending, ...invoices]) if (r.method) byMethod[r.method] += r._sum.amountCents ?? 0;
  const sum = (k: string) => s.movements.filter((m) => m.kind === k).reduce((t, m) => t + m.amountCents, 0);
  const cash = { opening: s.openingCents, received: byMethod.DINHEIRO, entries: sum("ENTRADA"), exits: sum("SAIDA") };
  return { byMethod, cash: { ...cash, expected: expectedCash(cash) } };
}

const head = {
  id: true,
  number: true,
  userId: true,
  openingCents: true,
  openedAt: true,
  closedAt: true,
  closedDay: true,
  countedCents: true,
  expectedCents: true,
  note: true,
  user: { select: { fullName: true } },
  closedBy: { select: { fullName: true } },
} as const;

// Quem fecha o próprio caixa só vê o esperado DEPOIS de contar.
export async function getShift(db: Db, actor: SessionUser, id: string) {
  const s = await db.cashShift.findUnique({
    where: { id },
    select: { ...head, movements: { orderBy: { createdAt: "asc" }, select: { id: true, kind: true, amountCents: true, reason: true, createdAt: true, createdBy: { select: { fullName: true } } } } },
  });
  if (!s) return null;
  const manager = can(actor.role, "cash.manage");
  if (!manager && s.userId !== actor.id) return null;
  const canSee = Boolean(s.closedAt) || manager;
  const t = canSee ? await shiftTotals(db, id) : null;
  return {
    id: s.id,
    number: s.number,
    userName: s.user.fullName,
    openingCents: s.openingCents,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt?.toISOString() ?? null,
    closedByName: s.closedBy?.fullName ?? null,
    countedCents: s.countedCents,
    expectedCents: s.expectedCents,
    note: s.note,
    totals: t,
    movements: s.movements.map((m) => ({ id: m.id, kind: m.kind, amountCents: m.amountCents, reason: m.reason, createdAt: m.createdAt.toISOString(), userName: m.createdBy?.fullName ?? null })),
  };
}
export type ShiftView = NonNullable<Awaited<ReturnType<typeof getShift>>>;

export async function myOpenShift(db: Db, actor: SessionUser) {
  const s = await openOf(db, actor.id);
  return s ? getShift(db, actor, s.id) : null;
}

export async function listShifts(db: Db, actor: SessionUser) {
  const rows = await db.cashShift.findMany({
    where: can(actor.role, "cash.manage") ? {} : { userId: actor.id },
    orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { number: "desc" }],
    take: 60,
    select: head,
  });
  return rows.map((s) => ({
    id: s.id,
    number: s.number,
    mine: s.userId === actor.id,
    userName: s.user.fullName,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt?.toISOString() ?? null,
    countedCents: s.countedCents,
    difference: s.countedCents !== null && s.expectedCents !== null ? s.countedCents - s.expectedCents : null,
  }));
}

// Dinheiro recebido por quem não tinha caixa aberto (gerente confere).
export async function cashOutsideShift(db: Db, date: DateStr) {
  const where = { businessDate: fromDateStr(date), method: "DINHEIRO" as const, cashShiftId: null };
  const q = { where, _sum: { amountCents: true } } as const;
  const r = await Promise.all([db.folioEntry.aggregate(q), db.posPayment.aggregate(q), db.pendingPayment.aggregate(q), db.invoicePayment.aggregate(q)]);
  return r.reduce((t, x) => t + (x._sum.amountCents ?? 0), 0);
}

