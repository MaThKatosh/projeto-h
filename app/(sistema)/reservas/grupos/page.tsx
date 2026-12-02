import Link from "next/link";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";
import { listGroups } from "@/lib/groups/service";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function GruposPage() {
  const tr = await getT();
  const { user } = await requirePermission("reservations.view");
  const list = await listGroups(getDb());
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/reservas" className="text-sm text-blue-700 underline">{tr("← Reservas")}</Link>
          <h1 className="mt-1 text-2xl font-bold">{tr("Grupos")}</h1>
          <p className="text-sm text-zinc-500">{tr("Excursões, eventos e famílias: vários quartos reservados, pagos e fechados juntos.")}</p>
        </div>
        {can(user.role, "reservations.manage") && <Link href="/reservas/grupos/novo" className="btn-primary">{tr("+ Novo grupo")}</Link>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs text-zinc-500">
            <tr>
              <th className="px-3 py-2">{tr("Nº")}</th>
              <th className="px-3 py-2">{tr("Grupo")}</th>
              <th className="px-3 py-2">{tr("Período")}</th>
              <th className="px-3 py-2">{tr("Quartos")}</th>
              <th className="px-3 py-2">{tr("A chegar")}</th>
              <th className="px-3 py-2">{tr("Na casa")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((g) => (
              <tr key={g.id} className="border-t border-zinc-100">
                <td className="px-3 py-2">{g.number}</td>
                <td className="px-3 py-2"><Link href={`/reservas/grupos/${g.id}`} className="font-semibold text-blue-700 underline">{g.name}</Link>{g.contactName && <span className="block text-xs text-zinc-500">{g.contactName}</span>}</td>
                <td className="px-3 py-2">{g.from && g.to ? `${formatDate(g.from, true)} → ${formatDate(g.to, true)}` : "—"}</td>
                <td className="px-3 py-2">{g.rooms}</td>
                <td className="px-3 py-2">{g.waiting}</td>
                <td className="px-3 py-2">{g.inHouse}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-zinc-500">{tr("Nenhum grupo ainda.")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
