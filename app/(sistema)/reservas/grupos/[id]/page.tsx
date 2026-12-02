import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { STATUS } from "@/lib/reservations/rules";
import { companyOptions } from "@/lib/billing/service";
import { getGroup } from "@/lib/groups/service";
import { getHotelInfo, getHotelSettings, listCardBrands } from "@/lib/settings";
import { HotelHeader } from "@/components/hotel-header";
import { LiveRefresher } from "@/components/live-refresher";
import { getT } from "@/lib/i18n/server";
import { PrintButton } from "../../../relatorios/[slug]/print-button";
import { GroupPanel, UnlinkButton } from "./panel";

export const dynamic = "force-dynamic";

export default async function GrupoPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("reservations.view");
  const { id } = await params;
  const db = getDb();
  const [g, settings, info, brands, companies] = await Promise.all([getGroup(db, id), getHotelSettings(db), getHotelInfo(db), listCardBrands(db, true), companyOptions(db)]);
  if (!g) notFound();
  const tr = await getT();
  const manage = can(user.role, "reservations.manage");
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/reservas/grupos" className="text-sm text-blue-700 underline">← {tr("Grupos")}</Link>
          <LiveRefresher types={["reservations.changed"]} />
        </div>
        <PrintButton />
      </div>
      <GroupPanel g={g} companies={companies} canManage={manage} canPost={can(user.role, "finance.post")} canOverLimit={can(user.role, "billing.manage")} paymentOptions={{ methods: settings.enabledMethods, brands: brands.map((b) => b.name) }} />
      <section className="card p-4 text-sm sm:p-6">
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-zinc-300 pb-3">
          <HotelHeader name={settings.hotelName} info={info} />
          <div className="text-right">
            <h1 className="text-lg font-bold">{tr("Grupo nº {0}", [g.number])}: {g.name}</h1>
            <div className="text-xs text-zinc-600">{[g.contactName, g.contactPhone].filter(Boolean).join(" · ")}</div>
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] print:min-w-0">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="py-2">{tr("Reserva")}</th>
                <th>{tr("Hóspede")}</th>
                <th>{tr("Quarto")}</th>
                <th>{tr("Período")}</th>
                <th className="text-right">{tr("Na conta")}</th>
                <th className="text-right">{tr("A lançar")}</th>
                <th className="text-right">{tr("Pago")}</th>
                <th className="text-right">{tr("Falta")}</th>
              </tr>
            </thead>
            <tbody>
              {g.rooms.map((r) => (
                <tr key={r.id} className="border-t border-zinc-100">
                  <td className="py-2 whitespace-nowrap">
                    <Link href={`/reservas/${r.id}`} className="font-semibold text-blue-700 underline">{r.number}</Link>{" "}
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${STATUS[r.status].chip}`}>{tr(STATUS[r.status].label)}</span>
                    {manage && <UnlinkButton groupId={g.id} reservationId={r.id} />}
                  </td>
                  <td className="max-w-40 break-words">{r.guestName}</td>
                  <td>{r.roomNumber ?? "—"} <span className="text-xs text-zinc-500">{r.typeName}</span></td>
                  <td className="whitespace-nowrap">{formatDate(r.checkIn)} → {formatDate(r.checkOut)}</td>
                  <td className="text-right whitespace-nowrap">{formatBRL(r.charges)}</td>
                  <td className="text-right whitespace-nowrap">{formatBRL(r.forecast)}</td>
                  <td className="text-right whitespace-nowrap">{formatBRL(r.paid)}</td>
                  <td className="text-right font-semibold whitespace-nowrap">{formatBRL(r.balance + r.forecast)}</td>
                </tr>
              ))}
              <tr className="border-t border-zinc-300 font-bold">
                <td colSpan={4} className="py-2">{tr("Total")}</td>
                <td className="text-right whitespace-nowrap">{formatBRL(g.totals.charges)}</td>
                <td className="text-right whitespace-nowrap">{formatBRL(g.totals.forecast)}</td>
                <td className="text-right whitespace-nowrap">{formatBRL(g.totals.paid)}</td>
                <td className="text-right whitespace-nowrap">{formatBRL(g.totals.charges + g.totals.forecast - g.totals.paid)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {g.notes && <p className="mt-3 rounded-lg bg-zinc-50 p-3 break-words">{g.notes}</p>}
        <p className="mt-3 text-xs text-zinc-500">{tr("“Pago” inclui o que foi para empresa ou conta pendente. Documento sem valor fiscal.")}</p>
      </section>
    </div>
  );
}
