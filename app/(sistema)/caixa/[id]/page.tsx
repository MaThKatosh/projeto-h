import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { isUuid } from "@/lib/text";
import { getShift } from "@/lib/cash/service";
import { getHotelInfo, getHotelSettings } from "@/lib/settings";
import { HotelHeader } from "@/components/hotel-header";
import { getT } from "@/lib/i18n/server";
import { PrintButton } from "../../relatorios/[slug]/print-button";
import { ShiftDetail } from "../detail";
import { ShiftActions } from "../panel";

export const dynamic = "force-dynamic";

export default async function CaixaDetalhePage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("cash.use");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const [s, settings, info] = await Promise.all([getShift(db, user, id), getHotelSettings(db), getHotelInfo(db)]);
  if (!s) notFound();
  const tr = await getT();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link href="/caixa" className="text-sm text-blue-700 underline">← {tr("Caixa")}</Link>
        <PrintButton />
      </div>
      <section className="card space-y-4 p-5">
        <HotelHeader name={settings.hotelName} info={info} />
        <h1 className="text-lg font-bold">{s.closedAt ? tr("Fechamento do caixa nº {0}", [s.number]) : tr("Caixa nº {0} (aberto)", [s.number])}</h1>
        <ShiftDetail s={s} />
        {!s.closedAt && <ShiftActions id={s.id} />}
        {s.closedAt && (
          <div className="grid gap-8 pt-8 sm:grid-cols-2">
            <div className="border-t border-zinc-500 pt-1 text-center text-xs">{s.userName}</div>
            <div className="border-t border-zinc-500 pt-1 text-center text-xs">{tr("Conferido por")}</div>
          </div>
        )}
      </section>
    </div>
  );
}
