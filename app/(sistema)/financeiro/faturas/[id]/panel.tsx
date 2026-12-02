"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { Icon, Rich } from "@/components/icon";
import { FieldError, FormMessage } from "@/components/field-error";
import { needsBrand, PaymentPicker, type PaymentOptions } from "@/components/payment-picker";
import { formatDate } from "@/lib/dates";
import { centsToInput, formatBRL } from "@/lib/money";
import { METHOD, type Method } from "@/lib/folio/rules";
import type { InvoiceView } from "@/lib/billing/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { closeInvoiceAction, receiveInvoiceAction, reverseInvoicePaymentAction, type BillingResult } from "../../empresas/actions";

type Mode = null | "receber" | "CANCELADA" | "BAIXADA" | { reverse: string };

// Recebimentos e situação da fatura (não sai na impressão).
export function InvoicePanel({ i, canReceive, canReverse, canManage, paymentOptions }: { i: InvoiceView; canReceive: boolean; canReverse: boolean; canManage: boolean; paymentOptions: PaymentOptions }) {
  const tr = useT();
  const router = useRouter();
  const open = i.state === "ABERTA" || i.state === "VENCIDA";
  const [mode, setMode] = useState<Mode>(null);
  const [method, setMethod] = useState<Method>(paymentOptions.methods.includes("PIX") ? "PIX" : paymentOptions.methods[0]);
  const [brand, setBrand] = useState("");
  const [amount, setAmount] = useState(centsToInput(i.remainingCents));
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ error?: string; fieldErrors?: FieldErrors }>({});
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<BillingResult>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setState({ error: r.error, fieldErrors: r.fieldErrors });
      setState({});
      setMode(null);
      setReason("");
      router.refresh();
    });
  const show = (m: Mode) => {
    setState({});
    setReason("");
    setMode(m);
  };

  return (
    <section className="card no-print space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{tr("Recebimentos")}</h2>
        {open && <div className="text-lg font-black">{tr("Falta receber")}: {formatBRL(i.remainingCents)}</div>}
      </div>
      {i.payments.length === 0 && <p className="text-sm text-zinc-400">{tr("Nenhum pagamento recebido até agora.")}</p>}
      <ul className="space-y-1 text-sm">
        {i.payments.map((p) => (
          <li key={p.id} className={`flex flex-wrap items-center gap-2 ${p.reversed ? "text-zinc-400 line-through" : p.isReversal ? "text-red-700" : ""}`}>
            <span className="flex-1">
              {formatDate(p.businessDate, true)} · {p.isReversal ? `${tr("Estorno")}: ` : ""}{tr(METHOD[p.method].label)}{p.cardBrand ? ` ${p.cardBrand}` : ""}{p.reference ? ` · ${p.reference}` : ""}{p.userName ? ` · ${p.userName}` : ""}{p.reason ? ` · ${p.reason}` : ""}
            </span>
            <b>{formatBRL(p.amountCents)}</b>
            {canReverse && !p.reversed && !p.isReversal && (open || i.state === "PAGA") && <button className="text-xs text-red-700 underline" onClick={() => show({ reverse: p.id })}>{tr("estornar")}</button>}
          </li>
        ))}
      </ul>
      {i.closeReason && <p className="text-sm text-zinc-600">{i.closedByName ?? "—"}: {i.closeReason}</p>}

      {open && (
        <div className="flex flex-wrap gap-2">
          {canReceive && <button className="btn bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => show("receber")}><Rich text={tr("💵 Receber")} /></button>}
          {canManage && i.paidCents === 0 && <button className="btn-secondary" onClick={() => show("CANCELADA")}>{tr("Cancelar fatura")}</button>}
          {canManage && <button className="btn-secondary" onClick={() => show("BAIXADA")}>{tr("Dar baixa (perda)")}</button>}
        </div>
      )}

      {mode === "receber" && (
        <form
          className="space-y-3 rounded-lg bg-zinc-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => receiveInvoiceAction(i.id, { method, amount, reference, cardBrand: brand, expectedBalance: i.remainingCents }));
          }}
        >
          <PaymentPicker options={paymentOptions} method={method} onMethod={setMethod} brand={brand} onBrand={setBrand} small />
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="text-xs text-zinc-500">{tr("Valor (R$)")}</span>
              <input className="field font-bold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <FieldError messages={state.fieldErrors?.amount} />
            </label>
            {method !== "DINHEIRO" && (
              <label>
                <span className="text-xs text-zinc-500">{method === "PIX" ? tr("ID da transação (opcional)") : tr("NSU / autorização (opcional)")}</span>
                <input className="field" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
                <FieldError messages={state.fieldErrors?.reference} />
              </label>
            )}
          </div>
          <div className="flex gap-2">
            <button className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={pending || needsBrand(paymentOptions, method, brand)}>{tr("Registrar pagamento")}</button>
            <button type="button" className="btn-secondary" onClick={() => show(null)}>{tr("Cancelar")}</button>
          </div>
        </form>
      )}

      {mode && mode !== "receber" && (
        <div className="space-y-2 rounded-lg bg-zinc-50 p-3">
          <p className="text-sm">
            <Icon e="⚠" />{" "}
            {mode === "CANCELADA" ? tr("As estadias voltam para “ainda sem fatura”.") : mode === "BAIXADA" ? tr("O hotel desiste de cobrar {0}.", [formatBRL(i.remainingCents)]) : tr("O pagamento é anulado e o valor volta a ser devido.")}
          </p>
          <label className="block">
            <span className="text-xs text-zinc-500">{tr("Motivo")}</span>
            <input className="field" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button className="btn bg-zinc-700 text-white" disabled={pending} onClick={() => run(() => (typeof mode === "object" ? reverseInvoicePaymentAction(mode.reverse, reason) : closeInvoiceAction(i.id, mode, reason)))}>{tr("Confirmar")}</button>
            <button className="btn-secondary" onClick={() => show(null)}>{tr("Voltar")}</button>
          </div>
        </div>
      )}
      <FormMessage error={state.fieldErrors ? undefined : state.error} />
    </section>
  );
}
