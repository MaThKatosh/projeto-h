"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useT } from "@/components/i18n";
import { Rich } from "@/components/icon";
import { FormMessage } from "@/components/field-error";
import { formatBRL } from "@/lib/money";
import type { FolioView } from "@/lib/folio/service";
import type { ReservationBilling } from "@/lib/billing/service";
import { billToCompanyAction, cancelBillAction, setReservationCompanyAction, type ActionResult } from "../actions";

export type CompanyOption = { id: string; name: string };
export type BillingProps = { billing: ReservationBilling; companies: CompanyOption[]; canOverLimit: boolean };

function useRun() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | undefined>();
  const run = (fn: () => Promise<ActionResult>, onOk: () => void) =>
    start(async () => {
      setError(undefined);
      const r = await fn();
      if (r.ok) onOk();
      else setError(r.fieldErrors ? Object.values(r.fieldErrors).flat()[0] : r.error);
    });
  return { pending, error, run };
}

// Escolhe as cobranças que a empresa vai pagar.
export function BillForm({ reservationId, folio, locked, billing, companies, canOverLimit, onDone }: BillingProps & { reservationId: string; folio: FolioView; locked: string[]; onDone: (msg: string) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const charges = folio.entries.filter((e) => e.kind === "COBRANCA" && !e.reversedAt && !e.reversalOfId && e.amountCents > 0 && !locked.includes(e.id));
  // Já vem marcado o da hospedagem; o consumo costuma ser do hóspede.
  const lodging = charges.filter((e) => e.category === "DIARIA" || e.category === "ISS" || e.category === "ESTACIONAMENTO").map((e) => e.id);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [companyId, setCompanyId] = useState(billing.companyId ?? "");
  const [note, setNote] = useState("");
  const [overLimit, setOverLimit] = useState(false);
  const { pending, error, run } = useRun();
  const chosen = (picked ?? lodging).filter((id) => charges.some((c) => c.id === id));
  const selected = charges.filter((c) => chosen.includes(c.id)).reduce((s, c) => s + c.amountCents, 0);
  const amount = Math.min(selected, Math.max(0, folio.balance));

  if (companies.length === 0 || folio.balance <= 0 || charges.length === 0) return null;
  if (!open) return <button type="button" className="btn-secondary" onClick={() => setOpen(true)}><Rich text={tr("🏢 Faturar para empresa")} /></button>;

  return (
    <div className="mt-3 w-full space-y-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm">
      <div className="font-semibold text-sky-900">{tr("Faturar para empresa")}</div>
      <p className="text-xs text-sky-800">{tr("Marque o que a empresa vai pagar. O resto continua na conta do hóspede.")}</p>
      <label className="block">
        <span className="text-xs text-zinc-600">{tr("Empresa")}</span>
        <select className="field" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">{tr("Escolha...")}</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <ul className="space-y-1">
        {charges.map((c) => (
          <li key={c.id}>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />
              <span className="min-w-0 flex-1 break-words">{c.description}</span>
              <span className="tabular-nums">{formatBRL(c.amountCents)}</span>
            </label>
          </li>
        ))}
      </ul>
      <label className="block">
        <span className="text-xs text-zinc-600">{tr("Nº do pedido ou autorização (opcional)")}</span>
        <input className="field" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
      </label>
      {selected > folio.balance && <p className="text-xs text-sky-800">{tr("Parte já foi paga: a empresa paga só o que falta ({0}).", [formatBRL(amount)])}</p>}
      <FormMessage error={error} />
      {canOverLimit && error?.startsWith("Passa do limite") && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={overLimit} onChange={(e) => setOverLimit(e.target.checked)} /> {tr("Liberar mesmo passando do limite")}</label>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn bg-sky-700 text-white hover:bg-sky-800"
          disabled={pending || amount <= 0 || !companyId}
          onClick={() =>
            run(
              () => billToCompanyAction(reservationId, { companyId, entryIds: chosen, note, overLimit }),
              () => {
                setOpen(false);
                setPicked(null);
                setNote("");
                setOverLimit(false);
                onDone("Faturado para a empresa.");
              }
            )
          }
        >
          {tr("Faturar {0}", [formatBRL(amount)])}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancelar")}</button>
      </div>
    </div>
  );
}

// Empresa da reserva e o que já foi faturado.
export function BillingCard({ reservationId, billing, companies, canManage, canCancel, active, onDone }: Omit<BillingProps, "canOverLimit"> & { reservationId: string; canManage: boolean; canCancel: boolean; active: boolean; onDone: (msg: string) => void }) {
  const tr = useT();
  const [undoing, setUndoing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useRun();
  if (companies.length === 0 && billing.bills.length === 0 && !billing.companyId) return null;
  // Empresa desativada depois de escolhida continua aparecendo.
  const options = billing.companyId && !companies.some((c) => c.id === billing.companyId) ? [...companies, { id: billing.companyId, name: billing.companyName ?? "" }] : companies;

  return (
    <section className="card p-5 text-sm">
      <h2 className="mb-2 font-semibold"><Rich text={tr("🏢 Empresa que paga")} /></h2>
      {canManage && active ? (
        <select
          className="field max-w-md"
          aria-label={tr("Empresa")}
          value={billing.companyId ?? ""}
          disabled={pending}
          onChange={(e) => {
            const value = e.target.value || null;
            run(() => setReservationCompanyAction(reservationId, value), () => onDone("Empresa da reserva alterada."));
          }}
        >
          <option value="">{tr("Nenhuma (o hóspede paga)")}</option>
          {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      ) : (
        <p>{billing.companyName ?? tr("Nenhuma (o hóspede paga)")}</p>
      )}
      <ul className="mt-2 space-y-1">
        {billing.bills.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 break-words">
              {tr("Faturado nº {0}", [b.number])}: {b.companyName} ·{" "}
              {b.invoice ? <Link className="text-blue-700 underline" href={`/financeiro/faturas/${b.invoice.id}`}>{tr("Fatura nº {0}", [b.invoice.number])}</Link> : tr("ainda sem fatura")}
            </span>
            <b>{formatBRL(b.amountCents)}</b>
            {canCancel && b.canCancel && <button className="text-xs text-red-700 underline" onClick={() => setUndoing(b.id)}>{tr("Desfazer")}</button>}
          </li>
        ))}
      </ul>
      {undoing && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="min-w-52 flex-1">
            <span className="text-xs text-zinc-500">{tr("Motivo")}</span>
            <input className="field" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button className="btn bg-red-600 text-white" disabled={pending} onClick={() => run(() => cancelBillAction(undoing, reason), () => { setUndoing(null); setReason(""); onDone("Faturamento desfeito: o valor voltou para a conta."); })}>{tr("Desfazer")}</button>
          <button className="btn-secondary" onClick={() => setUndoing(null)}>{tr("Voltar")}</button>
        </div>
      )}
      <div className="mt-2"><FormMessage error={error} /></div>
    </section>
  );
}
