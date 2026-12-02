import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { isUuid } from "@/lib/text";
import { formatDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { formatCnpj, INVOICE_STATE } from "@/lib/billing/rules";
import { getInvoice } from "@/lib/billing/service";
import { getHotelInfo, getHotelSettings, listCardBrands } from "@/lib/settings";
import { LiveRefresher } from "@/components/live-refresher";
import { getT } from "@/lib/i18n/server";
import { HotelHeader } from "@/components/hotel-header";
import { PrintButton } from "../../../relatorios/[slug]/print-button";
import { InvoicePanel } from "./panel";

export const dynamic = "force-dynamic";

export default async function FaturaPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("finance.view");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const [i, settings, info, brands] = await Promise.all([getInvoice(db, id), getHotelSettings(db), getHotelInfo(db), listCardBrands(db, true)]);
  if (!i) notFound();
  const tr = await getT();
  const st = INVOICE_STATE[i.state];
  const c = i.company;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <LiveRefresher types={["reservations.changed"]} />
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link href={`/financeiro/empresas/${c.id}`} className="text-sm text-blue-700 underline">← {c.name}</Link>
        <PrintButton />
      </div>
      <InvoicePanel key={`${i.state}-${i.remainingCents}`} i={i} canReceive={can(user.role, "finance.post")} canReverse={can(user.role, "finance.reverse")} canManage={can(user.role, "billing.manage")} paymentOptions={{ methods: settings.enabledMethods, brands: brands.map((b) => b.name) }} />

      <section className="card p-4 text-sm sm:p-6">
        <header className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-zinc-300 pb-3">
          <div>
            <HotelHeader name={settings.hotelName} info={info} />
            <h1 className="mt-2 text-lg font-bold">{tr("Fatura nº {0}", [i.number])} <span className={`ml-1 rounded px-2 py-0.5 text-xs font-semibold ${st.cls}`}>{tr(st.label)}</span></h1>
          </div>
          <div className="text-right text-xs text-zinc-600">
            <div>{tr("Emissão")}: {formatDate(i.issueDate, true)}</div>
            <div className="text-base font-bold text-zinc-900">{tr("Vencimento")}: {formatDate(i.dueDate, true)}</div>
          </div>
        </header>
        <p className="mb-4 rounded-lg border border-zinc-300 p-2 text-center text-xs font-semibold">{tr("Documento sem valor fiscal. Não substitui a nota fiscal.")}</p>
        <div className="mb-4">
          <div className="font-semibold">{c.name}</div>
          <div className="text-zinc-600">{[c.cnpj && `CNPJ ${formatCnpj(c.cnpj)}`, c.address, [c.city, c.state].filter(Boolean).join("/")].filter(Boolean).join(" · ")}</div>
          <div className="text-zinc-600">{[c.contactName, c.phone, c.email].filter(Boolean).join(" · ")}</div>
        </div>

        {i.lines.map((l) => {
          const items = l.items.reduce((s, x) => s + x.amountCents, 0);
          return (
            <div key={l.billId} className="mb-3 break-inside-avoid border-t border-zinc-200 pt-2">
              <div className="flex justify-between gap-3 font-semibold">
                <span className="min-w-0 break-words">{l.guestName}</span>
                <span className="whitespace-nowrap">{formatBRL(l.amountCents)}</span>
              </div>
              <div className="text-xs text-zinc-500">
                {tr("Reserva nº {0}", [l.reservationNumber])} · {tr("quarto {0}", [l.roomNumber ?? "—"])} · {formatDate(l.checkIn, true)} → {formatDate(l.checkOut, true)}
                {l.note && ` · ${tr("Pedido / autorização:")} ${l.note}`}
              </div>
              <ul className="mt-1">
                {l.items.map((x, k) => (
                  <li key={k} className="flex justify-between gap-3 border-b border-dotted border-zinc-200 py-0.5">
                    <span className="min-w-0 break-words">{x.description}</span>
                    <span className="whitespace-nowrap tabular-nums">{formatBRL(x.amountCents)}</span>
                  </li>
                ))}
                {items > l.amountCents && (
                  <li className="flex justify-between gap-3 py-0.5 text-zinc-600"><span>{tr("Já pago pelo hóspede")}</span><span>{formatBRL(l.amountCents - items)}</span></li>
                )}
              </ul>
            </div>
          );
        })}

        <dl className="ml-auto mt-4 max-w-xs space-y-1 border-t border-zinc-300 pt-3">
          <div className="flex justify-between gap-4"><dt>{tr("Total da fatura")}</dt><dd>{formatBRL(i.amountCents)}</dd></div>
          {i.paidCents !== 0 && <div className="flex justify-between gap-4"><dt>{tr("Recebido")}</dt><dd>{formatBRL(i.paidCents)}</dd></div>}
          {(i.state === "ABERTA" || i.state === "VENCIDA") && <div className="flex justify-between gap-4 text-base font-bold"><dt>{tr("Falta pagar")}</dt><dd>{formatBRL(i.remainingCents)}</dd></div>}
        </dl>
        {i.notes && <p className="mt-4 rounded-lg bg-zinc-50 p-3 break-words whitespace-pre-wrap">{i.notes}</p>}
      </section>
    </div>
  );
}
