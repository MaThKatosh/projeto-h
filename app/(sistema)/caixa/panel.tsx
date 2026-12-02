"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { Rich } from "@/components/icon";
import { FieldError, FormMessage } from "@/components/field-error";
import type { FieldErrors } from "@/lib/auth/validation";
import { closeShiftAction, moveCashAction, openShiftAction, type CashResult } from "./actions";

type State = { error?: string; fieldErrors?: FieldErrors };

function useRun(onDone: (r: CashResult) => void) {
  const [state, setState] = useState<State>({});
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<CashResult>) =>
    start(async () => {
      const r = await fn();
      setState(r.ok ? {} : { error: r.error, fieldErrors: r.fieldErrors });
      if (r.ok) onDone(r);
    });
  return { state, pending, run };
}

function Money({ name, label, errors }: { name: string; label: string; errors?: string[] }) {
  return (
    <label className="block">
      <span className="text-xs text-zinc-500">{label}</span>
      <input className="field font-bold" name={name} inputMode="decimal" placeholder="0,00" required />
      <FieldError messages={errors} />
    </label>
  );
}

export function OpenShift() {
  const tr = useT();
  const router = useRouter();
  const { state, pending, run } = useRun(() => router.refresh());
  return (
    <form
      className="card max-w-md space-y-3 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        run(() => openShiftAction(data));
      }}
    >
      <h2 className="font-semibold">{tr("Abrir o meu caixa")}</h2>
      <p className="text-sm text-zinc-600">{tr("Conte o troco que está na gaveta agora. A partir daqui, o que você receber entra sozinho neste caixa.")}</p>
      <Money name="opening" label={tr("Troco na gaveta (R$)")} errors={state.fieldErrors?.opening} />
      <FormMessage error={state.fieldErrors ? undefined : state.error} />
      <button className="btn-primary" disabled={pending}>{tr("Abrir caixa")}</button>
    </form>
  );
}

// Entrada, retirada e fechamento de um caixa aberto.
export function ShiftActions({ id }: { id: string }) {
  const tr = useT();
  const router = useRouter();
  const [mode, setMode] = useState<null | "ENTRADA" | "SAIDA" | "fechar">(null);
  const { state, pending, run } = useRun((r) => {
    setMode(null);
    if (r.id) router.push(`/caixa/${r.id}`);
    router.refresh();
  });
  return (
    <div className="no-print space-y-3">
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" onClick={() => setMode("SAIDA")}>{tr("Retirar dinheiro (sangria)")}</button>
        <button className="btn-secondary" onClick={() => setMode("ENTRADA")}>{tr("Colocar dinheiro (troco)")}</button>
        <button className="btn-primary" onClick={() => setMode("fechar")}><Rich text={tr("🔒 Fechar caixa")} /></button>
      </div>
      {mode && (
        <form
          key={mode}
          className="max-w-md space-y-3 rounded-lg bg-zinc-50 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            run(() => (mode === "fechar" ? closeShiftAction(id, data) : moveCashAction(id, { ...data, kind: mode })));
          }}
        >
          {mode === "fechar" ? (
            <>
              <p className="text-sm">{tr("Conte TODO o dinheiro da gaveta, com o troco. O sistema mostra a diferença depois. Não dá para reabrir.")}</p>
              <Money name="counted" label={tr("Dinheiro contado (R$)")} errors={state.fieldErrors?.counted} />
              <label className="block">
                <span className="text-xs text-zinc-500">{tr("Observação (opcional)")}</span>
                <input className="field" name="note" maxLength={300} />
              </label>
            </>
          ) : (
            <>
              <Money name="amount" label={mode === "SAIDA" ? tr("Valor retirado (R$)") : tr("Valor colocado (R$)")} errors={state.fieldErrors?.amount} />
              <label className="block">
                <span className="text-xs text-zinc-500">{tr("Motivo")}</span>
                <input className="field" name="reason" maxLength={200} required />
                <FieldError messages={state.fieldErrors?.reason} />
              </label>
            </>
          )}
          <FormMessage error={state.fieldErrors ? undefined : state.error} />
          <div className="flex gap-2">
            <button className="btn-primary" disabled={pending}>{mode === "fechar" ? tr("Confirmar fechamento") : tr("Registrar")}</button>
            <button type="button" className="btn-secondary" onClick={() => setMode(null)}>{tr("Cancelar")}</button>
          </div>
        </form>
      )}
    </div>
  );
}
