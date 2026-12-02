"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { Rich } from "@/components/icon";
import { FieldError, FormMessage } from "@/components/field-error";
import { needsBrand, PaymentPicker, type PaymentOptions } from "@/components/payment-picker";
import { centsToInput, formatBRL } from "@/lib/money";
import type { Method } from "@/lib/folio/rules";
import type { GroupView } from "@/lib/groups/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { billGroupAction, cancelGroupAction, checkOutGroupAction, linkReservationAction, payGroupAction, postGroupNightsAction, unlinkReservationAction, updateGroupAction, type GroupResult } from "../actions";

type Mode = null | "pagar" | "empresa" | "cancelar" | "editar" | "saida";
type State = { error?: string; fieldErrors?: FieldErrors; ok?: string; problems?: string[] };

export function GroupPanel({ g, companies, canManage, canPost, canOverLimit, paymentOptions }: { g: GroupView; companies: { id: string; name: string }[]; canManage: boolean; canPost: boolean; canOverLimit: boolean; paymentOptions: PaymentOptions }) {
  const tr = useT();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [state, setState] = useState<State>({});
  const [pending, start] = useTransition();
  const [method, setMethod] = useState<Method>(paymentOptions.methods.includes("PIX") ? "PIX" : paymentOptions.methods[0]);
  const [brand, setBrand] = useState("");
  const [over, setOver] = useState(false);
  const inHouse = g.rooms.filter((r) => r.status === "HOSPEDADA").length;
  const waiting = g.rooms.filter((r) => r.status === "CONFIRMADA").length;
  const show = (m: Mode) => {
    setState({});
    setMode(m);
  };
  const run = (fn: () => Promise<GroupResult>, text?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setState({ error: r.error, fieldErrors: r.fieldErrors });
      setState({ ok: r.done === undefined ? text : tr("{0} check-out(s) feito(s).", [r.done]), problems: r.problems });
      setMode(null);
      router.refresh();
    });
  const submit = (fn: (d: Record<string, FormDataEntryValue>) => Promise<GroupResult>, text: string) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    run(() => fn(d), text);
  };
  const cancel = <button type="button" className="btn-secondary" onClick={() => show(null)}>{tr("Voltar")}</button>;
  const box = "space-y-3 rounded-lg bg-zinc-50 p-4";

  return (
    <section className="card no-print space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-zinc-600">{tr("{0} a chegar · {1} na casa", [waiting, inHouse])}</div>
        <div className="text-lg font-black">{tr("Falta receber")}: {formatBRL(g.due)}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        {canPost && g.due > 0 && <button className="btn bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => show("pagar")}><Rich text={tr("💵 Receber do grupo")} /></button>}
        {canPost && inHouse > 0 && <button className="btn-secondary" disabled={pending} onClick={() => run(() => postGroupNightsAction(g.id), "Diárias lançadas.")}>{tr("Lançar diárias de todos")}</button>}
        {canPost && inHouse > 0 && companies.length > 0 && <button className="btn-secondary" onClick={() => show("empresa")}><Rich text={tr("🏢 Empresa paga")} /></button>}
        {canManage && inHouse > 0 && <button className="btn bg-blue-600 text-white hover:bg-blue-700" onClick={() => show("saida")}><Rich text={tr("🧳 Check-out do grupo")} /></button>}
        {canManage && <button className="btn-secondary" onClick={() => show("editar")}>{tr("Editar")}</button>}
        {canManage && waiting > 0 && <button className="btn-secondary text-red-700" onClick={() => show("cancelar")}>{tr("Cancelar quartos a chegar")}</button>}
      </div>

      {mode === "pagar" && (
        <form key={g.due} className={box} onSubmit={submit((d) => payGroupAction(g.id, { ...d, method, cardBrand: brand, expectedBalance: g.due }), "Pagamento registrado.")}>
          <p className="text-sm">{tr("O valor é dividido entre os quartos: primeiro o que já está na conta, depois as noites que ainda virão.")}</p>
          <PaymentPicker options={paymentOptions} method={method} onMethod={setMethod} brand={brand} onBrand={setBrand} small />
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="text-xs text-zinc-500">{tr("Valor (R$)")}</span><input className="field font-bold" name="amount" inputMode="decimal" defaultValue={centsToInput(g.due)} /><FieldError messages={state.fieldErrors?.amount} /></label>
            {method !== "DINHEIRO" && <label><span className="text-xs text-zinc-500">{method === "PIX" ? tr("ID da transação (opcional)") : tr("NSU / autorização (opcional)")}</span><input className="field" name="reference" maxLength={60} /><FieldError messages={state.fieldErrors?.reference} /></label>}
          </div>
          <div className="flex gap-2"><button className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={pending || needsBrand(paymentOptions, method, brand)}>{tr("Registrar pagamento")}</button>{cancel}</div>
        </form>
      )}
      {mode === "empresa" && (
        <form className={box} onSubmit={submit((d) => billGroupAction(g.id, String(d.companyId), over), "Contas passadas para a empresa.")}>
          <p className="text-sm">{tr("Tudo o que está em aberto na conta de quem está na casa passa para a empresa. Lance as diárias antes.")}</p>
          <label className="block max-w-md"><span className="text-xs text-zinc-500">{tr("Empresa")}</span><select className="field" name="companyId">{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          {canOverLimit && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} /> {tr("Liberar acima do limite da empresa")}</label>}
          <div className="flex gap-2"><button className="btn-primary" disabled={pending}>{tr("Confirmar")}</button>{cancel}</div>
        </form>
      )}
      {mode === "saida" && (
        <div className={box}>
          <p className="text-sm">{tr("Faz o check-out de todos os quartos com a conta zerada. Os outros ficam na lista com o motivo.")}</p>
          <div className="flex gap-2"><button className="btn-primary" disabled={pending} onClick={() => run(() => checkOutGroupAction(g.id))}>{tr("Confirmar check-out do grupo")}</button>{cancel}</div>
        </div>
      )}
      {mode === "cancelar" && (
        <form className={box} onSubmit={submit((d) => cancelGroupAction(g.id, String(d.reason)), "Quartos cancelados.")}>
          <p className="text-sm">{tr("Cancela os {0} quarto(s) que ainda não chegaram.", [waiting])}</p>
          <label className="block"><span className="text-xs text-zinc-500">{tr("Motivo")}</span><input className="field" name="reason" maxLength={300} required /></label>
          <div className="flex gap-2"><button className="btn bg-red-600 text-white" disabled={pending}>{tr("Cancelar os quartos")}</button>{cancel}</div>
        </form>
      )}
      {mode === "editar" && (
        <div className={box}>
          <form className="space-y-3" onSubmit={submit((d) => updateGroupAction(g.id, d), "Grupo salvo.")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className="text-xs text-zinc-500">{tr("Nome do grupo")}</span><input className="field" name="name" defaultValue={g.name} maxLength={80} required /><FieldError messages={state.fieldErrors?.name} /></label>
              <label><span className="text-xs text-zinc-500">{tr("Responsável")}</span><input className="field" name="contactName" defaultValue={g.contactName ?? ""} maxLength={80} /></label>
              <label><span className="text-xs text-zinc-500">{tr("Telefone")}</span><input className="field" name="contactPhone" defaultValue={g.contactPhone ?? ""} maxLength={30} /></label>
              <label><span className="text-xs text-zinc-500">{tr("Observações")}</span><input className="field" name="notes" defaultValue={g.notes ?? ""} maxLength={500} /></label>
            </div>
            <div className="flex gap-2"><button className="btn-primary" disabled={pending}>{tr("Salvar")}</button>{cancel}</div>
          </form>
          <form className="flex flex-wrap items-end gap-2 border-t border-zinc-200 pt-3" onSubmit={submit((d) => linkReservationAction(g.id, String(d.number)), "Reserva incluída no grupo.")}>
            <label><span className="text-xs text-zinc-500">{tr("Incluir reserva já feita (nº)")}</span><input className="field w-40" name="number" inputMode="numeric" required /></label>
            <button className="btn-secondary" disabled={pending}>{tr("Incluir no grupo")}</button>
          </form>
        </div>
      )}
      <FormMessage error={state.error} success={state.ok} />
      {state.problems && state.problems.length > 0 && (
        <ul className="list-disc rounded-lg bg-amber-50 py-2 pr-3 pl-7 text-sm text-amber-900">{state.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
    </section>
  );
}

export function UnlinkButton({ groupId, reservationId }: { groupId: string; reservationId: string }) {
  const tr = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="no-print ml-2 text-[11px] text-zinc-500 underline"
      disabled={pending}
      title={tr("A reserva continua existindo, só sai do grupo.")}
      onClick={() =>
        start(async () => {
          await unlinkReservationAction(groupId, reservationId);
          router.refresh();
        })
      }
    >
      {tr("tirar do grupo")}
    </button>
  );
}
