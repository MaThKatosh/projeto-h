import Link from "next/link";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { getBusinessDate } from "@/lib/hotel-date";
import { formatBRL } from "@/lib/money";
import { cashOutsideShift, listShifts, myOpenShift } from "@/lib/cash/service";
import { dateTime } from "@/components/time";
import { getT } from "@/lib/i18n/server";
import { ShiftDetail } from "./detail";
import { OpenShift, ShiftActions } from "./panel";

export const dynamic = "force-dynamic";

export default async function CaixaPage() {
  const tr = await getT();
  const { user } = await requirePermission("cash.use");
  const db = getDb();
  const manager = can(user.role, "cash.manage");
  const [mine, list, outside] = await Promise.all([myOpenShift(db, user), listShifts(db, user), manager ? cashOutsideShift(db, await getBusinessDate(db)) : 0]);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">{tr("Caixa")}</h1>
        <p className="text-sm text-zinc-500">{tr("Abra no começo do turno e feche no fim. O sistema confere o dinheiro para você.")}</p>
      </div>
      {outside !== 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {tr("Hoje, {0} em dinheiro foram registrados por quem não tinha caixa aberto.", [formatBRL(outside)])}
        </p>
      )}
      {mine ? (
        <section className="card space-y-4 p-5">
          <h2 className="font-semibold">{tr("Meu caixa nº {0} (aberto)", [mine.number])}</h2>
          <ShiftDetail s={mine} />
          <ShiftActions id={mine.id} />
        </section>
      ) : (
        <OpenShift />
      )}
      <section className="card overflow-x-auto p-5">
        <h2 className="mb-2 font-semibold">{manager ? tr("Todos os caixas") : tr("Meus caixas")}</h2>
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="py-2">{tr("Nº")}</th>
              <th>{tr("Funcionário")}</th>
              <th>{tr("Abertura")}</th>
              <th>{tr("Fechamento")}</th>
              <th className="text-right">{tr("Contado")}</th>
              <th className="text-right">{tr("Diferença")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className="border-t border-zinc-100">
                <td className="py-2"><Link className="font-semibold text-blue-700 underline" href={`/caixa/${s.id}`}>{s.number}</Link></td>
                <td>{s.userName}</td>
                <td>{dateTime(s.openedAt)}</td>
                <td>{s.closedAt ? dateTime(s.closedAt) : <b className="text-emerald-700">{tr("aberto")}</b>}</td>
                <td className="text-right">{s.countedCents === null ? "—" : formatBRL(s.countedCents)}</td>
                <td className={`text-right font-semibold ${s.difference ? "text-red-700" : ""}`}>{s.difference === null ? "—" : formatBRL(s.difference)}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-zinc-400">{tr("Nenhum caixa ainda.")}</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
