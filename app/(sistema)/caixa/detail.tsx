import { formatBRL } from "@/lib/money";
import { METHOD, METHODS } from "@/lib/folio/rules";
import type { ShiftView } from "@/lib/cash/service";
import { dateTime } from "@/components/time";
import { getT } from "@/lib/i18n/server";

export async function ShiftDetail({ s }: { s: ShiftView }) {
  const tr = await getT();
  const line = (label: string, value: string, cls = "") => (
    <div className={`flex justify-between gap-4 ${cls}`}><dt>{label}</dt><dd className="whitespace-nowrap tabular-nums">{value}</dd></div>
  );
  const diff = s.countedCents !== null && s.expectedCents !== null ? s.countedCents - s.expectedCents : null;
  return (
    <div className="space-y-4 text-sm">
      <div className="text-zinc-600">
        {s.userName} · {tr("aberto em {0}", [dateTime(s.openedAt)])}
        {s.closedAt && <> · {tr("fechado em {0} por {1}", [dateTime(s.closedAt), s.closedByName ?? "—"])}</>}
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <dl className="space-y-1">
          <div className="font-semibold">{tr("Dinheiro na gaveta")}</div>
          {line(tr("Troco inicial"), formatBRL(s.openingCents))}
          {s.totals && (
            <>
              {line(tr("Recebido em dinheiro"), formatBRL(s.totals.cash.received))}
              {line(tr("Colocado"), formatBRL(s.totals.cash.entries))}
              {line(tr("Retirado"), formatBRL(-s.totals.cash.exits))}
              {line(tr("Deveria ter"), formatBRL(s.expectedCents ?? s.totals.cash.expected), "border-t border-zinc-300 pt-1 font-bold")}
            </>
          )}
          {s.countedCents !== null && line(tr("Contado"), formatBRL(s.countedCents), "font-bold")}
          {diff !== null && line(diff === 0 ? tr("Diferença") : diff > 0 ? tr("Sobrou") : tr("Faltou"), formatBRL(Math.abs(diff)), `font-bold ${diff === 0 ? "text-emerald-700" : "text-red-700"}`)}
        </dl>
        {s.totals && (
          <dl className="space-y-1">
            <div className="font-semibold">{tr("Recebido por forma de pagamento")}</div>
            {METHODS.map((m) => <div key={m}>{line(tr(METHOD[m].label), formatBRL(s.totals!.byMethod[m]))}</div>)}
          </dl>
        )}
      </div>
      {s.movements.length > 0 && (
        <div>
          <div className="font-semibold">{tr("Retiradas e entradas")}</div>
          <ul>
            {s.movements.map((m) => (
              <li key={m.id} className="flex justify-between gap-3 border-b border-zinc-100 py-1">
                <span className="min-w-0 break-words">{dateTime(m.createdAt)} · {m.kind === "SAIDA" ? tr("Retirado") : tr("Colocado")}: {m.reason}{m.userName ? ` · ${m.userName}` : ""}</span>
                <b className="whitespace-nowrap">{formatBRL(m.kind === "SAIDA" ? -m.amountCents : m.amountCents)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.note && <p className="rounded-lg bg-zinc-50 p-3 break-words">{s.note}</p>}
    </div>
  );
}
