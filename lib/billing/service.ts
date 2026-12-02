import type { Db } from "@/lib/db-types";
import type { Failure, SessionUser } from "@/lib/auth/service";
import { fieldErrors } from "@/lib/auth/validation";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { addDays, fromDateStr, toDateStr, type DateStr } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { getBusinessDate } from "@/lib/hotel-date";
import { lockFolio, STALE_BALANCE } from "@/lib/locks";
import { checkPaymentChoice } from "@/lib/settings";
import { folioTotals, METHOD, paymentSchema, type Method } from "@/lib/folio/rules";
import { lockedEntryIds, reverseRaw } from "@/lib/folio/service";
import { isUuid } from "@/lib/text";
import { billSchema, companySchema, invoiceSchema, invoiceState, reasonSchema } from "@/lib/billing/rules";

// ================================================================
// FATURAMENTO PARA EMPRESAS
// Conta do quarto → "a empresa paga" (CompanyBill) → fatura (Invoice)
// → recebimentos (InvoicePayment, entram no borderô do dia).
// ================================================================

type Result<T = object> = ({ ok: true } & T) | Failure;
const bad = (error: string): Failure => ({ ok: false, error });
const REVIEW = "Revise os campos destacados.";

// Uma mudança por vez em cada empresa (limite, fatura, recebimento).
// Quem também mexe na conta do quarto pega SEMPRE conta → empresa.
async function lockCompany(db: Db, id: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"company:" + id}))`;
}

const total = (l: { amountCents: number }[]) => l.reduce((s, x) => s + x.amountCents, 0);

// ---------------------------------------------------------------- empresas

export async function saveCompany(db: Db, actor: SessionUser, id: string | null, input: unknown): Promise<Result<{ id: string }>> {
  if (!can(actor.role, "billing.manage")) return bad("Só gerente ou administrador pode cadastrar empresas.");
  if (id !== null && !isUuid(id)) return bad("Empresa não encontrada.");
  const parsed = companySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const { creditLimit, ...d } = parsed.data;
  if (d.cnpj) {
    const clash = await db.company.findFirst({ where: { cnpj: d.cnpj, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
    if (clash) return { ok: false, error: REVIEW, fieldErrors: { cnpj: ["Já existe uma empresa com este CNPJ."] } };
  }
  const data = { ...d, creditLimitCents: creditLimit };
  const c = id ? await db.company.update({ where: { id }, data, select: { id: true } }) : await db.company.create({ data, select: { id: true } });
  await audit(db, "billing.company", { userId: actor.id, metadata: { id: c.id, name: d.name, termDays: d.termDays, creditLimit } });
  return { ok: true, id: c.id };
}

// Quanto a empresa deve: o que ainda não virou fatura + faturas em aberto.
async function companyOwed(db: Db, companyId: string) {
  const [free, open] = await Promise.all([
    db.companyBill.aggregate({ where: { companyId, invoiceId: null, canceledAt: null }, _sum: { amountCents: true } }),
    db.invoice.findMany({ where: { companyId, status: "ABERTA" }, select: { amountCents: true, payments: { select: { amountCents: true } } } }),
  ]);
  const toInvoice = free._sum.amountCents ?? 0;
  const invoiced = open.reduce((s, i) => s + i.amountCents - total(i.payments), 0);
  return { toInvoice, invoiced, total: toInvoice + invoiced };
}

export type CompanyRow = { id: string; name: string; cnpj: string | null; active: boolean; toInvoice: number; invoiced: number; overdue: number };

export async function listCompanies(db: Db): Promise<CompanyRow[]> {
  const today = await getBusinessDate(db);
  const rows = await db.company.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      cnpj: true,
      active: true,
      bills: { where: { invoiceId: null, canceledAt: null }, select: { amountCents: true } },
      invoices: { where: { status: "ABERTA" }, select: { amountCents: true, dueDate: true, payments: { select: { amountCents: true } } } },
    },
  });
  return rows.map((c) => {
    const left = c.invoices.map((i) => ({ due: toDateStr(i.dueDate), amountCents: i.amountCents - total(i.payments) }));
    return {
      id: c.id,
      name: c.name,
      cnpj: c.cnpj,
      active: c.active,
      toInvoice: total(c.bills),
      invoiced: total(left),
      overdue: total(left.filter((x) => x.due < today)),
    };
  });
}

export async function companyOptions(db: Db) {
  return db.company.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
}

export async function getCompany(db: Db, id: string) {
  const today = await getBusinessDate(db);
  const c = await db.company.findUnique({ where: { id } });
  if (!c) return null;
  const [bills, invoices, owed] = await Promise.all([
    db.companyBill.findMany({
      where: { companyId: id, invoiceId: null, canceledAt: null },
      orderBy: { number: "asc" },
      select: {
        id: true,
        amountCents: true,
        note: true,
        reservation: { select: { id: true, number: true, status: true, checkIn: true, checkOut: true } },
        guest: { select: { fullName: true } },
      },
    }),
    db.invoice.findMany({
      where: { companyId: id },
      orderBy: { number: "desc" },
      take: 200,
      select: { id: true, number: true, status: true, amountCents: true, issueDate: true, dueDate: true, payments: { select: { amountCents: true } } },
    }),
    companyOwed(db, id),
  ]);
  return {
    today,
    defaultDue: addDays(today, c.termDays),
    owed,
    company: {
      id: c.id,
      name: c.name,
      cnpj: c.cnpj,
      contactName: c.contactName,
      phone: c.phone,
      email: c.email,
      address: c.address,
      city: c.city,
      state: c.state,
      notes: c.notes,
      termDays: c.termDays,
      creditLimitCents: c.creditLimitCents,
      active: c.active,
    },
    bills: bills.map((b) => ({
      id: b.id,
      amountCents: b.amountCents,
      note: b.note,
      guestName: b.guest.fullName,
      reservationId: b.reservation.id,
      reservationNumber: b.reservation.number,
      inHouse: b.reservation.status === "HOSPEDADA",
      checkIn: toDateStr(b.reservation.checkIn),
      checkOut: toDateStr(b.reservation.checkOut),
    })),
    invoices: invoices.map((i) => ({
      id: i.id,
      number: i.number,
      state: invoiceState(i.status, toDateStr(i.dueDate), today),
      amountCents: i.amountCents,
      paidCents: total(i.payments),
      issueDate: toDateStr(i.issueDate),
      dueDate: toDateStr(i.dueDate),
    })),
  };
}
export type CompanyDetail = NonNullable<Awaited<ReturnType<typeof getCompany>>>;

// ---------------------------------------------------------------- na reserva

export async function setReservationCompany(db: Db, actor: SessionUser, reservationId: string, companyId: string | null): Promise<Result> {
  if (!can(actor.role, "reservations.manage")) return bad("Seu cargo não pode alterar reservas.");
  if (!isUuid(reservationId) || (companyId !== null && !isUuid(companyId))) return bad("Escolha a empresa.");
  const r = await db.reservation.findUnique({ where: { id: reservationId }, select: { status: true } });
  if (!r) return bad("Reserva não encontrada.");
  if (r.status !== "CONFIRMADA" && r.status !== "HOSPEDADA") return bad("Esta reserva já foi encerrada.");
  const c = companyId ? await db.company.findFirst({ where: { id: companyId, active: true }, select: { name: true } }) : null;
  if (companyId && !c) return bad("Escolha a empresa.");
  await db.reservation.update({ where: { id: reservationId }, data: { companyId } });
  await db.reservationEvent.create({ data: { reservationId, userId: actor.id, type: "empresa", message: c?.name ?? null } });
  return { ok: true };
}

export async function reservationBilling(db: Db, reservationId: string) {
  const [r, rows] = await Promise.all([
    db.reservation.findUnique({ where: { id: reservationId }, select: { companyId: true, company: { select: { name: true } } } }),
    db.companyBill.findMany({
      where: { reservationId, canceledAt: null },
      orderBy: { number: "asc" },
      select: {
        id: true,
        number: true,
        amountCents: true,
        invoice: { select: { id: true, number: true } },
        company: { select: { name: true } },
        reservation: { select: { status: true } },
      },
    }),
  ]);
  return {
    companyId: r?.companyId ?? null,
    companyName: r?.company?.name ?? null,
    bills: rows.map((b) => ({
      id: b.id,
      number: b.number,
      companyName: b.company.name,
      amountCents: b.amountCents,
      invoice: b.invoice,
      canCancel: !b.invoice && b.reservation.status === "HOSPEDADA",
    })),
  };
}
export type ReservationBilling = Awaited<ReturnType<typeof reservationBilling>>;

// Cobranças escolhidas da conta passam para a empresa.
export async function billToCompany(db: Db, actor: SessionUser, reservationId: string, input: unknown): Promise<Result<{ number: number }>> {
  if (!can(actor.role, "finance.post")) return bad("Seu cargo não pode fazer lançamentos na conta.");
  if (!isUuid(reservationId)) return bad("Reserva não encontrada.");
  const parsed = billSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const { companyId, entryIds, note, overLimit } = parsed.data;
  await lockFolio(db, reservationId);
  await lockCompany(db, companyId);

  const r = await db.reservation.findUnique({
    where: { id: reservationId },
    select: { status: true, guestId: true, folio: { select: { id: true, kind: true, amountCents: true, description: true, reversalOfId: true, reversedAt: true } } },
  });
  const company = await db.company.findFirst({ where: { id: companyId, active: true } });
  if (!r) return bad("Reserva não encontrada.");
  if (!company) return bad("Escolha a empresa.");
  if (r.status !== "HOSPEDADA") return bad("Só dá para faturar com o hóspede ainda na casa (antes de confirmar o check-out).");
  const locked = new Set(await lockedEntryIds(db, reservationId));
  if (entryIds.some((id) => locked.has(id))) return bad("Alguma dessas cobranças já foi faturada ou está numa conta pendente.");
  const ids = new Set(entryIds);
  const chosen = r.folio.filter((e) => ids.has(e.id));
  if (chosen.length !== ids.size || chosen.some((e) => e.kind !== "COBRANCA" || e.reversalOfId || e.reversedAt || e.amountCents <= 0)) {
    return bad("Escolha só cobranças ativas desta conta.");
  }
  const balance = folioTotals(r.folio).balance;
  if (balance <= 0) return bad("A conta não tem saldo a pagar.");
  // Se parte já foi paga, só o que falta vai para a empresa.
  const amount = Math.min(total(chosen), balance);

  if (company.creditLimitCents > 0) {
    const owed = (await companyOwed(db, companyId)).total;
    if (owed + amount > company.creditLimitCents && !(overLimit && can(actor.role, "billing.manage"))) {
      return bad(`Passa do limite da empresa: deve ${formatBRL(owed)} de ${formatBRL(company.creditLimitCents)}. Só gerente ou administrador pode liberar.`);
    }
  }

  const today = fromDateStr(await getBusinessDate(db));
  const bill = await db.companyBill.create({
    data: {
      companyId,
      reservationId,
      guestId: r.guestId,
      amountCents: amount,
      items: chosen.map((e) => ({ entryId: e.id, description: e.description, amountCents: e.amountCents })),
      note,
      businessDate: today,
      createdById: actor.id,
    },
    select: { id: true, number: true },
  });
  const entry = await db.folioEntry.create({
    data: { reservationId, kind: "FATURADO", description: `Faturado nº ${bill.number}: ${company.name}`, amountCents: amount, reference: bill.id, businessDate: today, createdById: actor.id },
    select: { id: true },
  });
  await db.companyBill.update({ where: { id: bill.id }, data: { folioEntryId: entry.id } });
  await db.reservationEvent.create({ data: { reservationId, userId: actor.id, type: "faturado", message: `${company.name}: ${formatBRL(amount)}` } });
  await audit(db, "billing.bill", { userId: actor.id, metadata: { reservationId, companyId, number: bill.number, amount, overLimit: Boolean(overLimit) } });
  return { ok: true, number: bill.number };
}

// Desfaz: o valor volta para a conta do hóspede (ainda na casa, sem fatura).
export async function cancelBill(db: Db, actor: SessionUser, billId: string, reason: unknown): Promise<Result> {
  if (!can(actor.role, "billing.manage")) return bad("Só gerente ou administrador pode desfazer um faturamento.");
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const first = isUuid(billId) ? await db.companyBill.findUnique({ where: { id: billId }, select: { reservationId: true, companyId: true } }) : null;
  if (!first) return bad("Faturamento não encontrado.");
  await lockFolio(db, first.reservationId);
  await lockCompany(db, first.companyId);
  const b = await db.companyBill.findUniqueOrThrow({
    where: { id: billId },
    select: { number: true, canceledAt: true, amountCents: true, folioEntryId: true, invoice: { select: { number: true } }, reservation: { select: { status: true } }, company: { select: { name: true } } },
  });
  if (b.canceledAt) return bad("Este faturamento já foi desfeito.");
  if (b.invoice) return bad(`Já está na fatura nº ${b.invoice.number}. Cancele a fatura primeiro.`);
  if (b.reservation.status !== "HOSPEDADA") return bad("O hóspede já saiu. Desfaça o check-out primeiro.");
  if (b.folioEntryId) await reverseRaw(db, actor.id, b.folioEntryId, parsed.data);
  await db.companyBill.update({ where: { id: billId }, data: { canceledAt: new Date(), cancelReason: parsed.data } });
  await db.reservationEvent.create({
    data: { reservationId: first.reservationId, userId: actor.id, type: "faturado", message: `Desfeito nº ${b.number} (${b.company.name}, ${formatBRL(b.amountCents)}): ${parsed.data}` },
  });
  await audit(db, "billing.cancel", { userId: actor.id, metadata: { billId, amount: b.amountCents, reason: parsed.data } });
  return { ok: true };
}

// ---------------------------------------------------------------- faturas

export type InvoiceLine = {
  billId: string;
  reservationNumber: number;
  guestName: string;
  roomNumber: string | null;
  checkIn: DateStr;
  checkOut: DateStr;
  note: string | null;
  items: { description: string; amountCents: number }[];
  amountCents: number;
};

export async function createInvoice(db: Db, actor: SessionUser, companyId: string, input: unknown): Promise<Result<{ id: string; number: number }>> {
  if (!can(actor.role, "billing.manage")) return bad("Só gerente ou administrador pode emitir faturas.");
  if (!isUuid(companyId)) return bad("Empresa não encontrada.");
  const parsed = invoiceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const { dueDate, notes } = parsed.data;
  const billIds = [...new Set(parsed.data.billIds)];
  await lockCompany(db, companyId);
  const today = await getBusinessDate(db);
  if (dueDate < today) return { ok: false, error: REVIEW, fieldErrors: { dueDate: ["O vencimento não pode ser antes de hoje."] } };
  const bills = await db.companyBill.findMany({
    where: { id: { in: billIds }, companyId },
    orderBy: { number: "asc" },
    select: {
      id: true,
      amountCents: true,
      items: true,
      note: true,
      invoiceId: true,
      canceledAt: true,
      guest: { select: { fullName: true } },
      reservation: { select: { number: true, status: true, checkIn: true, checkOut: true, room: { select: { number: true } } } },
    },
  });
  if (bills.length !== billIds.length || bills.some((b) => b.invoiceId || b.canceledAt)) return bad("Alguma dessas estadias já está em outra fatura. Atualize a tela.");
  const staying = bills.find((b) => b.reservation.status === "HOSPEDADA");
  if (staying) return bad(`${staying.guest.fullName} ainda está na casa. Emita a fatura depois do check-out.`);
  const lines: InvoiceLine[] = bills.map((b) => ({
    billId: b.id,
    reservationNumber: b.reservation.number,
    guestName: b.guest.fullName,
    roomNumber: b.reservation.room?.number ?? null,
    checkIn: toDateStr(b.reservation.checkIn),
    checkOut: toDateStr(b.reservation.checkOut),
    note: b.note,
    items: ((b.items as { description: string; amountCents: number }[]) ?? []).map((i) => ({ description: i.description, amountCents: i.amountCents })),
    amountCents: b.amountCents,
  }));
  const amountCents = total(lines);
  const inv = await db.invoice.create({
    data: { companyId, amountCents, issueDate: fromDateStr(today), dueDate: fromDateStr(dueDate), lines, notes, createdById: actor.id },
    select: { id: true, number: true },
  });
  await db.companyBill.updateMany({ where: { id: { in: billIds } }, data: { invoiceId: inv.id } });
  await audit(db, "billing.invoice", { userId: actor.id, metadata: { id: inv.id, number: inv.number, companyId, amountCents, dueDate } });
  return { ok: true, ...inv };
}

export async function getInvoice(db: Db, id: string) {
  const today = await getBusinessDate(db);
  const i = await db.invoice.findUnique({
    where: { id },
    include: {
      company: true,
      createdBy: { select: { fullName: true } },
      closedBy: { select: { fullName: true } },
      payments: { orderBy: { createdAt: "asc" }, include: { createdBy: { select: { fullName: true } }, reversal: { select: { id: true } } } },
    },
  });
  if (!i) return null;
  const paidCents = total(i.payments);
  const c = i.company;
  return {
    id: i.id,
    number: i.number,
    state: invoiceState(i.status, toDateStr(i.dueDate), today),
    amountCents: i.amountCents,
    paidCents,
    remainingCents: i.status === "ABERTA" ? i.amountCents - paidCents : 0,
    issueDate: toDateStr(i.issueDate),
    dueDate: toDateStr(i.dueDate),
    lines: i.lines as unknown as InvoiceLine[],
    notes: i.notes,
    createdByName: i.createdBy?.fullName ?? null,
    closedByName: i.closedBy?.fullName ?? null,
    closeReason: i.closeReason,
    company: { id: c.id, name: c.name, cnpj: c.cnpj, contactName: c.contactName, phone: c.phone, email: c.email, address: c.address, city: c.city, state: c.state },
    payments: i.payments.map((p) => ({
      id: p.id,
      method: p.method as Method,
      cardBrand: p.cardBrand,
      amountCents: p.amountCents,
      reference: p.reference,
      businessDate: toDateStr(p.businessDate),
      userName: p.createdBy?.fullName ?? null,
      isReversal: Boolean(p.reversalOfId),
      reversed: Boolean(p.reversal),
      reason: p.reverseReason,
    })),
  };
}
export type InvoiceView = NonNullable<Awaited<ReturnType<typeof getInvoice>>>;

// Trava a empresa da fatura e devolve a fatura já atualizada.
async function lockInvoice(db: Db, id: string) {
  const first = isUuid(id) ? await db.invoice.findUnique({ where: { id }, select: { companyId: true } }) : null;
  if (!first) return null;
  await lockCompany(db, first.companyId);
  return getInvoice(db, id);
}
const isOpen = (i: InvoiceView) => i.state === "ABERTA" || i.state === "VENCIDA";

export async function receiveInvoice(db: Db, actor: SessionUser, id: string, input: unknown): Promise<Result<{ settled: boolean }>> {
  if (!can(actor.role, "finance.post")) return bad("Seu cargo não pode receber pagamentos.");
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: REVIEW, fieldErrors: fieldErrors(parsed.error) };
  const { method, amount, reference, cardBrand, expectedBalance } = parsed.data;
  const choice = await checkPaymentChoice(db, method, cardBrand);
  if (choice) return bad(choice);
  const i = await lockInvoice(db, id);
  if (!i) return bad("Fatura não encontrada.");
  if (!isOpen(i)) return bad("Esta fatura já foi encerrada.");
  if (expectedBalance !== undefined && expectedBalance !== i.remainingCents) return bad(STALE_BALANCE);
  if (amount > i.remainingCents) return bad(`O valor passa do que falta (${formatBRL(i.remainingCents)}).`);
  const isCard = method === "CREDITO" || method === "DEBITO";
  await db.invoicePayment.create({
    data: { invoiceId: id, method, cardBrand: isCard ? cardBrand : null, amountCents: amount, reference, businessDate: fromDateStr(await getBusinessDate(db)), createdById: actor.id },
  });
  const settled = amount === i.remainingCents;
  if (settled) await db.invoice.update({ where: { id }, data: { status: "PAGA", closedAt: new Date(), closedById: actor.id } });
  await audit(db, "billing.payment", { userId: actor.id, metadata: { id, number: i.number, method, amount, settled } });
  return { ok: true, settled };
}

export async function reverseInvoicePayment(db: Db, actor: SessionUser, paymentId: string, reason: unknown): Promise<Result> {
  if (!can(actor.role, "finance.reverse")) return bad("Só gerente ou administrador pode estornar.");
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const p = isUuid(paymentId) ? await db.invoicePayment.findUnique({ where: { id: paymentId } }) : null;
  const i = p ? await lockInvoice(db, p.invoiceId) : null;
  const now = i?.payments.find((x) => x.id === paymentId);
  if (!p || !i || !now) return bad("Pagamento não encontrado.");
  if (now.isReversal || now.reversed) return bad("Este pagamento já foi estornado.");
  if (i.state === "BAIXADA" || i.state === "CANCELADA") return bad("Esta fatura já foi encerrada.");
  await db.invoicePayment.create({
    data: {
      invoiceId: i.id,
      method: p.method,
      cardBrand: p.cardBrand,
      amountCents: -p.amountCents,
      reference: p.reference,
      businessDate: fromDateStr(await getBusinessDate(db)),
      createdById: actor.id,
      reversalOfId: p.id,
      reverseReason: parsed.data,
    },
  });
  if (i.state === "PAGA") await db.invoice.update({ where: { id: i.id }, data: { status: "ABERTA", closedAt: null, closedById: null } });
  await audit(db, "billing.payment_reversed", { userId: actor.id, metadata: { id: i.id, number: i.number, amount: p.amountCents, reason: parsed.data } });
  return { ok: true };
}

// CANCELADA: errou a fatura, as estadias voltam para "a faturar".
// BAIXADA: a empresa não vai pagar (perda).
export async function closeInvoice(db: Db, actor: SessionUser, id: string, how: "CANCELADA" | "BAIXADA", reason: unknown): Promise<Result> {
  if (!can(actor.role, "billing.manage")) return bad("Só gerente ou administrador pode encerrar faturas.");
  if (how !== "CANCELADA" && how !== "BAIXADA") return bad("Não foi possível.");
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const i = await lockInvoice(db, id);
  if (!i) return bad("Fatura não encontrada.");
  if (!isOpen(i)) return bad("Esta fatura já foi encerrada.");
  if (how === "CANCELADA") {
    if (i.paidCents !== 0) return bad("A fatura tem pagamento. Estorne o pagamento antes de cancelar.");
    await db.companyBill.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
  }
  await db.invoice.update({ where: { id }, data: { status: how, closedAt: new Date(), closedById: actor.id, closeReason: parsed.data } });
  await audit(db, how === "CANCELADA" ? "billing.invoice_canceled" : "billing.writeoff", { userId: actor.id, metadata: { id, number: i.number, amount: i.remainingCents, reason: parsed.data } });
  return { ok: true };
}

// Recebido de faturas num dia (entra no borderô).
export async function invoicePaymentsByDay(db: Db, date: DateStr) {
  const rows = await db.invoicePayment.findMany({ where: { businessDate: fromDateStr(date) }, select: { method: true, amountCents: true } });
  const byMethod = Object.fromEntries((Object.keys(METHOD) as Method[]).map((m) => [m, 0])) as Record<Method, number>;
  for (const r of rows) byMethod[r.method as Method] += r.amountCents;
  return { byMethod, total: total(rows) };
}
