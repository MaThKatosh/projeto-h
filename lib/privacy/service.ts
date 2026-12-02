import type { Db } from "@/lib/db-types";
import type { Failure, SessionUser } from "@/lib/auth/service";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { toDateStr } from "@/lib/dates";

// ================================================================
// LGPD — dados dos hóspedes
// Exportar (direito de acesso) e anonimizar (direito de eliminação /
// fim do prazo de guarda). Anonimizar mantém as estadias e os valores
// (contabilidade), mas apaga quem era a pessoa.
// ================================================================

const ANON_PREFIX = "Hóspede anonimizado";

// Tudo o que o hotel guarda sobre a pessoa, num arquivo só.
export async function exportGuest(db: Db, actor: SessionUser, guestId: string) {
  const g = await db.guest.findUnique({
    where: { id: guestId },
    select: {
      fullName: true, docType: true, docNumber: true, docIssuer: true, birthDate: true, gender: true, nationality: true, profession: true,
      phone: true, email: true, address: true, zipCode: true, city: true, state: true, country: true, notes: true, createdAt: true, updatedAt: true,
      reservations: {
        orderBy: { checkIn: "asc" },
        select: {
          number: true, status: true, checkIn: true, checkOut: true, adults: true, children: true, source: true,
          travelPurpose: true, transport: true, arrivingFrom: true, nextDestination: true,
          room: { select: { number: true } },
          vehicles: { select: { plate: true, model: true, color: true } },
          folio: { select: { kind: true, description: true, amountCents: true, businessDate: true } },
        },
      },
      companionOf: { select: { reservation: { select: { number: true, checkIn: true, checkOut: true } } } },
    },
  });
  if (!g) return null;
  await audit(db, "privacy.export", { userId: actor.id, metadata: { guestId } });
  return {
    geradoEm: new Date().toISOString(),
    aviso: "Dados pessoais guardados pelo hotel sobre o titular (LGPD, art. 18).",
    hospede: { ...g, birthDate: g.birthDate ? toDateStr(g.birthDate) : null, reservations: undefined, companionOf: undefined },
    estadias: g.reservations.map((r) => ({
      ...r,
      checkIn: toDateStr(r.checkIn),
      checkOut: toDateStr(r.checkOut),
      quarto: r.room?.number ?? null,
      room: undefined,
      conta: r.folio.map((f) => ({ ...f, businessDate: toDateStr(f.businessDate), valor: f.amountCents / 100, amountCents: undefined })),
      folio: undefined,
    })),
    comoAcompanhante: g.companionOf.map((c) => ({ reserva: c.reservation.number, entrada: toDateStr(c.reservation.checkIn), saida: toDateStr(c.reservation.checkOut) })),
  };
}

// Pode anonimizar? Não com estadia em andamento/futura nem conta pendente aberta.
async function blocker(db: Db, guestId: string): Promise<string | null> {
  const active = await db.reservation.count({ where: { status: { in: ["CONFIRMADA", "HOSPEDADA"] }, OR: [{ guestId }, { companions: { some: { guestId } } }] } });
  if (active) return "O hóspede tem reserva ativa ou futura. Anonimize depois da estadia.";
  const pending = await db.pendingAccount.count({ where: { guestId, status: "ABERTA" } });
  if (pending) return "O hóspede tem conta pendente em aberto.";
  const bill = await db.companyBill.count({ where: { guestId, canceledAt: null, OR: [{ invoiceId: null }, { invoice: { status: "ABERTA" } }] } });
  if (bill) return "A estadia do hóspede foi faturada para uma empresa e ainda não foi paga.";
  return null;
}

// O nome e as placas também aparecem em textos: observações, histórico,
// descrições da conta, pedidos do quarto, comandas e contas pendentes.
async function scrubTexts(db: Db, guestId: string, fullName: string) {
  const log = await db.setting.findUnique({ where: { key: "siteLog" } });
  if (Array.isArray(log?.value)) {
    const value = (log.value as { name?: string }[]).filter((x) => x.name?.toLowerCase() !== fullName.toLowerCase());
    await db.setting.update({ where: { key: "siteLog" }, data: { value } });
  }
  const stays = await db.reservation.findMany({
    where: { OR: [{ guestId }, { companions: { some: { guestId } } }] },
    select: { id: true, guestId: true, cancelReason: true, group: true, vehicles: { select: { plate: true } } },
  });
  for (const r of stays) {
    const holder = r.guestId === guestId;
    const plates = holder ? r.vehicles.map((v) => v.plate).filter((p) => p !== "ANONIM") : [];
    const clean = (s: string) => [fullName, ...plates].reduce((t, w) => (w.length >= 3 ? t.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), w === fullName ? ANON_PREFIX : "ANONIM") : t), s);

    if (r.group) {
      const g = r.group;
      const isContact = g.contactName?.trim().toLowerCase() === fullName.trim().toLowerCase();
      await db.reservationGroup.update({
        where: { id: g.id },
        data: { name: clean(g.name), notes: g.notes && clean(g.notes), ...(isContact ? { contactName: null, contactPhone: null } : {}) },
      });
    }

    const events = await db.reservationEvent.findMany({ where: { reservationId: r.id, message: { not: null } }, select: { id: true, message: true } });
    for (const e of events) if (clean(e.message!) !== e.message) await db.reservationEvent.update({ where: { id: e.id }, data: { message: clean(e.message!) } });
    if (r.cancelReason && clean(r.cancelReason) !== r.cancelReason) await db.reservation.update({ where: { id: r.id }, data: { cancelReason: clean(r.cancelReason) } });
    if (!holder) continue;

    // Textos livres da estadia do titular: apaga.
    await db.reservation.update({ where: { id: r.id }, data: { notes: null, arrivingFrom: null, nextDestination: null } });
    await db.guestRequest.updateMany({ where: { reservationId: r.id }, data: { message: null } });
    await db.comanda.updateMany({ where: { reservationId: r.id }, data: { customerName: null } });

    // Conta: só o texto muda (o banco libera apenas isso, e só nesta transação).
    const entries = await db.folioEntry.findMany({ where: { reservationId: r.id }, select: { id: true, description: true } });
    await db.$executeRaw`SELECT set_config('hotel.anonymize', 'on', true)`;
    for (const e of entries) if (clean(e.description) !== e.description) await db.folioEntry.update({ where: { id: e.id }, data: { description: clean(e.description) } });
    await db.$executeRaw`SELECT set_config('hotel.anonymize', 'off', true)`;

    const pend = await db.pendingAccount.findMany({ where: { reservationId: r.id }, select: { id: true, reason: true, items: true } });
    for (const p of pend) {
      const items = ((p.items as { entryId?: string; description: string; amountCents: number }[]) ?? []).map((i) => ({ ...i, description: clean(i.description) }));
      await db.pendingAccount.update({ where: { id: p.id }, data: { reason: clean(p.reason), items } });
    }

    const bills = await db.companyBill.findMany({ where: { reservationId: r.id }, select: { id: true, items: true, note: true, companyId: true } });
    for (const b of bills) {
      const items = ((b.items as { entryId?: string; description: string; amountCents: number }[]) ?? []).map((i) => ({ ...i, description: clean(i.description) }));
      await db.companyBill.update({ where: { id: b.id }, data: { items, note: b.note && clean(b.note) } });
    }
    // Na fatura, só as linhas desta estadia (pode haver outros hóspedes).
    const mine = new Set(bills.map((b) => b.id));
    const invoices = await db.invoice.findMany({ where: { companyId: { in: bills.map((b) => b.companyId) } }, select: { id: true, lines: true } });
    for (const i of invoices) {
      const lines = (i.lines as { billId: string; guestName: string; note: string | null; items: { description: string; amountCents: number }[] }[]) ?? [];
      if (!lines.some((l) => mine.has(l.billId))) continue;
      const next = lines.map((l) => (mine.has(l.billId) ? { ...l, guestName: clean(l.guestName), note: l.note && clean(l.note), items: l.items.map((x) => ({ ...x, description: clean(x.description) })) } : l));
      await db.invoice.update({ where: { id: i.id }, data: { lines: next } });
    }
  }
}

async function wipe(db: Db, guestId: string) {
  const before = (await db.guest.findUniqueOrThrow({ where: { id: guestId }, select: { fullName: true } })).fullName;
  await db.guest.update({
    where: { id: guestId },
    data: {
      fullName: `${ANON_PREFIX} ${guestId.slice(0, 8)}`,
      docType: null, docNumber: null, docIssuer: null, birthDate: null, gender: null, profession: null,
      phone: null, email: null, address: null, zipCode: null, notes: null,
      // cidade/estado/país e nacionalidade ficam (estatística, sem identificar a pessoa)
    },
  });
  await scrubTexts(db, guestId, before);
  // placas de veículo também identificam a pessoa
  await db.vehicle.updateMany({
    where: { reservation: { OR: [{ guestId }] } },
    data: { plate: "ANONIM", model: null, color: null },
  });
}

export async function anonymizeGuest(db: Db, actor: SessionUser, guestId: string): Promise<{ ok: true } | Failure> {
  if (!can(actor.role, "settings.manage")) return { ok: false, error: "Só gerente ou administrador pode anonimizar hóspedes." };
  const g = await db.guest.findUnique({ where: { id: guestId }, select: { fullName: true } });
  if (!g) return { ok: false, error: "Hóspede não encontrado." };
  if (g.fullName.startsWith(ANON_PREFIX)) return { ok: false, error: "Este hóspede já foi anonimizado." };
  const b = await blocker(db, guestId);
  if (b) return { ok: false, error: b };
  await wipe(db, guestId);
  await audit(db, "privacy.anonymize", { userId: actor.id, metadata: { guestId } });
  return { ok: true };
}

// Hóspedes cuja última estadia terminou há mais de X anos.
async function oldGuests(db: Db, years: number) {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - years);
  const rows = await db.guest.findMany({
    where: {
      NOT: { fullName: { startsWith: ANON_PREFIX } },
      reservations: { none: { checkOut: { gte: limit } } },
      companionOf: { none: { reservation: { checkOut: { gte: limit } } } },
      pending: { none: { status: "ABERTA" } },
      createdAt: { lt: limit },
    },
    select: { id: true },
    take: 5000,
  });
  return rows.map((r) => r.id);
}

export async function countOldGuests(db: Db, years: number) {
  return (await oldGuests(db, years)).length;
}

export async function anonymizeOld(db: Db, actor: SessionUser, years: number): Promise<{ ok: true; count: number } | Failure> {
  if (!can(actor.role, "settings.manage")) return { ok: false, error: "Só gerente ou administrador pode anonimizar hóspedes." };
  if (!Number.isInteger(years) || years < 1 || years > 30) return { ok: false, error: "Informe o prazo em anos (1 a 30)." };
  const ids = await oldGuests(db, years);
  for (const id of ids) await wipe(db, id);
  await audit(db, "privacy.anonymize.bulk", { userId: actor.id, metadata: { years, count: ids.length } });
  return { ok: true, count: ids.length };
}
