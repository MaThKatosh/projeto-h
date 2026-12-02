import Link from "next/link";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { getBusinessDate } from "@/lib/hotel-date";
import { addDays } from "@/lib/dates";
import { listRatePlans } from "@/lib/rates/service";
import { getT } from "@/lib/i18n/server";
import { GroupForm } from "./form";

export const dynamic = "force-dynamic";

export default async function NovoGrupoPage() {
  const tr = await getT();
  await requirePermission("reservations.manage");
  const db = getDb();
  const [today, plans, types] = await Promise.all([
    getBusinessDate(db),
    listRatePlans(db, { activeOnly: true }),
    db.roomType.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, capacity: true } }),
  ]);
  return (
    <div className="space-y-4">
      <div>
        <Link href="/reservas/grupos" className="text-sm text-blue-700 underline">← {tr("Grupos")}</Link>
        <h1 className="mt-1 text-2xl font-bold">{tr("Novo grupo")}</h1>
        <p className="text-sm text-zinc-500">{tr("Cria uma reserva para cada quarto. Se faltar um quarto, nada é reservado.")}</p>
      </div>
      <GroupForm today={today} tomorrow={addDays(today, 1)} plans={plans} types={types} />
    </div>
  );
}
