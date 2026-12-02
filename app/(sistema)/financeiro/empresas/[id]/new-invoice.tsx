"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { FieldError, FormMessage } from "@/components/field-error";
import { formatDate, type DateStr } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import type { CompanyDetail } from "@/lib/billing/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { createInvoiceAction } from "../actions";

export function NewInvoice({ companyId, bills, today, defaultDue, canManage }: { companyId: string; bills: CompanyDetail["bills"]; today: DateStr; defaultDue: DateStr; canManage: boolean }) {
  const tr = useT();
  const router = useRouter();
  const ready = bills.filter((b) => !b.inHouse);
  const [picked, setPicked] = useState<string[]>(ready.map((b) => b.id));
  const [dueDate, setDueDate] = useState<string>(defaultDue);
  const [notes, setNotes] = useState("");
  const [state, setState] = useState<{ error?: string; fieldErrors?: FieldErrors }>({});
  const [pending, start] = useTransition();
  const sum = bills.filter((b) => picked.includes(b.id)).reduce((s, b) => s + b.amountCents, 0);

  return (
    <section className="card p-4">
      <h2 className="mb-2 font-semibold">{tr("Estadias ainda sem fatura")}</h2>
      {bills.length === 0 && <p className="text-sm text-zinc-400">{tr("Nenhuma. Na conta do hóspede, use “Faturar para empresa”.")}</p>}
      <ul className="space-y-1 text-sm">
        {bills.map((b) => (
          <li key={b.id}>
            <label className="flex items-start gap-2 border-b border-zinc-100 py-1">
              {canManage && <input type="checkbox" className="mt-1" disabled={b.inHouse} checked={picked.includes(b.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, b.id] : p.filter((x) => x !== b.id)))} />}
              <span className="min-w-0 flex-1 break-words">
                {b.guestName} · <Link className="text-blue-700 underline" href={`/reservas/${b.reservationId}`}>{tr("reserva nº {0}", [b.reservationNumber])}</Link> · {formatDate(b.checkIn)} → {formatDate(b.checkOut)}
                {b.note && <span className="block text-xs text-zinc-500">{tr("Pedido / autorização:")} {b.note}</span>}
                {b.inHouse && <span className="block text-xs text-amber-700">{tr("Ainda na casa: entra na fatura depois do check-out.")}</span>}
              </span>
              <b className="whitespace-nowrap">{formatBRL(b.amountCents)}</b>
            </label>
          </li>
        ))}
      </ul>
      {canManage && ready.length > 0 && (
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await createInvoiceAction(companyId, { billIds: picked, dueDate, notes });
              if (r.ok) router.push(`/financeiro/faturas/${r.id}`);
              else setState({ error: r.error, fieldErrors: r.fieldErrors });
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="text-xs text-zinc-500">{tr("Vencimento")}</span>
              <input type="date" className="field" min={today} value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
              <FieldError messages={state.fieldErrors?.dueDate} />
            </label>
            <label className="sm:col-span-2">
              <span className="text-xs text-zinc-500">{tr("Texto na fatura (ex.: chave Pix, dados para depósito)")}</span>
              <input className="field" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <FormMessage error={state.fieldErrors ? undefined : state.error} />
          <button className="btn-primary" disabled={pending || picked.length === 0}>{tr("Emitir fatura de {0}", [formatBRL(sum)])}</button>
        </form>
      )}
    </section>
  );
}
