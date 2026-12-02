import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { getReservation } from "@/lib/reservations/service";
import { getFolio } from "@/lib/folio/service";
import { buildReceipt, CATEGORY_LABEL, METHOD } from "@/lib/folio/rules";
import { pendingForReservation } from "@/lib/pending/service";
import { getHotelInfo, getHotelSettings } from "@/lib/settings";
import { formatDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { dateTime } from "@/components/time";
import { getT } from "@/lib/i18n/server";
import { HotelHeader } from "@/components/hotel-header";
import { PrintButton } from "../../../relatorios/[slug]/print-button";

export const dynamic = "force-dynamic";

// Comprovante provisório para o hóspede: o que foi cobrado e pago até agora.
// Não é documento fiscal e não altera nada na conta.
export default async function ComprovantePage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("finance.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const [r, folio, pendings, settings, info] = await Promise.all([getReservation(db, id), getFolio(db, id), pendingForReservation(db, id), getHotelSettings(db), getHotelInfo(db)]);
  if (!r || !folio) notFound();
  const tr = await getT();
  const c = buildReceipt(folio.entries, pendings);
  const back = <Link href={`/reservas/${r.id}`} className="text-sm text-blue-700 underline">{tr("← Voltar para a reserva nº {0}", [r.number])}</Link>;

  if (c.empty) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {back}
        <p className="card p-6 text-center text-zinc-600">{tr("Ainda não há lançamento na conta. O comprovante fica disponível depois do primeiro.")}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        {back}
        <PrintButton />
      </div>
      <section className="card p-4 text-sm sm:p-6">
        <header className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-zinc-300 pb-3">
          <div>
            <HotelHeader name={settings.hotelName} info={info} />
            <h1 className="mt-2 text-lg font-bold">{tr("Comprovante de pagamento (provisório)")}</h1>
          </div>
          <div className="text-right text-xs text-zinc-600">
            <div>{tr("Reserva nº {0}", [r.number])}</div>
            <div>{tr("Emitido em {0}", [dateTime(new Date().toISOString())])}</div>
          </div>
        </header>

        <p className="mb-4 rounded-lg border border-amber-400 bg-amber-50 p-2 text-center font-semibold text-amber-900">
          {tr("Documento sem valor fiscal. Não substitui a nota fiscal.")}
        </p>

        <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Field label={tr("Hóspede")} value={r.guest.fullName} wide />
          <Field label={tr("Documento")} value={r.guest.docNumber ? [r.guest.docType, r.guest.docNumber].filter(Boolean).join(" ") : ""} wide />
          <Field label={tr("Quarto")} value={r.roomNumber ?? ""} />
          <Field label={tr("Entrada")} value={formatDate(r.checkIn, true)} />
          <Field label={tr("Saída")} value={formatDate(r.checkOut, true)} />
        </div>

        {c.charges.length > 0 && (
          <Table
            title={tr("Cobranças")}
            rows={c.charges.map((e) => ({
              id: e.id,
              date: formatDate(e.businessDate, true),
              text: [e.category ? tr(CATEGORY_LABEL[e.category]) : "", e.description].filter(Boolean).join(": "),
              note: e.quantity > 1 && e.unitCents ? tr("({0} × {1})", [e.quantity, formatBRL(e.unitCents)]) : "",
              value: formatBRL(e.amountCents),
            }))}
            total={formatBRL(c.charged)}
            totalLabel={tr("Total das cobranças")}
          />
        )}
        {c.payments.length > 0 ? (
          <Table
            title={tr("Pagamentos")}
            rows={c.payments.map((p) => ({
              id: p.id,
              date: formatDate(p.businessDate, true),
              text: p.isRefund ? tr("Devolução ao hóspede") : tr(METHOD[p.method].label),
              note: [p.isRefund ? tr(METHOD[p.method].label) : "", p.cardBrand, p.installments && p.installments > 1 ? `${p.installments}x` : "", p.pendingNumber ? tr("Conta pendente nº {0}", [p.pendingNumber]) : "", p.reference && `${tr("ref.")} ${p.reference}`].filter(Boolean).join(" · "),
              value: formatBRL(p.amountCents),
            }))}
            total={formatBRL(c.paid)}
            totalLabel={tr("Total pago")}
          />
        ) : (
          <p className="mb-4 text-zinc-600">{tr("Nenhum pagamento recebido até agora.")}</p>
        )}

        <dl className="ml-auto max-w-xs space-y-1 border-t border-zinc-300 pt-3">
          {c.billed.map((b) => <Line key={b.id} label={b.description} value={formatBRL(b.amountCents)} />)}
          {c.waived > 0 && <Line label={tr("Baixado pelo hotel")} value={formatBRL(c.waived)} />}
          <Line strong label={c.due < 0 ? tr("Crédito do hóspede") : tr("Falta pagar")} value={formatBRL(Math.abs(c.due))} />
        </dl>

        <p className="mt-4 text-xs text-zinc-500">{tr("Mostra só o que foi lançado até a emissão. Outras despesas da estadia ainda podem entrar na conta.")}</p>
        <div className="mt-10 grid gap-8 sm:grid-cols-2">
          <div className="border-t border-zinc-500 pt-1 text-center text-xs">{tr("Assinatura do hóspede")}</div>
          <div className="border-t border-zinc-500 pt-1 text-center text-xs">{tr("Recepção")}: {user.fullName}</div>
        </div>
      </section>
    </div>
  );
}

function Field({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <div className="text-[10px] text-zinc-500">{label}</div>
      <div className="min-h-5 font-medium break-words">{value || "-"}</div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "text-base font-bold" : ""}`}>
      <dt>{label}</dt>
      <dd className="whitespace-nowrap">{value}</dd>
    </div>
  );
}

function Table({ title, rows, total, totalLabel }: { title: string; rows: { id: string; date: string; text: string; note: string; value: string }[]; total: string; totalLabel: string }) {
  return (
    <div className="mb-4">
      <h2 className="mb-1 text-xs font-bold tracking-wide text-zinc-500 uppercase">{title}</h2>
      <table className="w-full text-sm print:text-sm!">
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} className="border-b border-zinc-100">
              <td className="w-24 py-1.5 pr-2 align-top whitespace-nowrap">{l.date}</td>
              <td className="py-1.5 pr-2 align-top break-words">{l.text}{l.note && <span className="block text-xs text-zinc-500">{l.note}</span>}</td>
              <td className="w-28 py-1.5 text-right align-top whitespace-nowrap">{l.value}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td colSpan={2} className="py-1.5">{totalLabel}</td>
            <td className="py-1.5 text-right whitespace-nowrap">{total}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
