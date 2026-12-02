"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { FieldError, FormMessage } from "@/components/field-error";
import { centsToInput } from "@/lib/money";
import { formatCnpj } from "@/lib/billing/rules";
import type { CompanyDetail } from "@/lib/billing/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { saveCompanyAction } from "./actions";

type Company = CompanyDetail["company"];

export function CompanyForm({ company }: { company?: Company }) {
  const tr = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [state, setState] = useState<{ error?: string; fieldErrors?: FieldErrors }>({});

  if (!open) {
    return (
      <button type="button" className={company ? "btn-secondary" : "btn-primary"} onClick={() => setOpen(true)}>
        {company ? tr("Editar empresa") : tr("+ Nova empresa")}
      </button>
    );
  }

  const field = (name: keyof Company, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, value?: string) => (
    <label className="block">
      <span className="text-xs text-zinc-500">{label}</span>
      <input className="field" name={name} defaultValue={value ?? String(company?.[name] ?? "")} {...extra} />
      <FieldError messages={state.fieldErrors?.[name]} />
    </label>
  );

  return (
    <form
      className="card w-full space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        start(async () => {
          const r = await saveCompanyAction(company?.id ?? null, { ...data, active: company ? data.active === "on" : true });
          if (!r.ok) return setState({ error: r.error, fieldErrors: r.fieldErrors });
          setState({});
          setOpen(false);
          if (company) router.refresh();
          else router.push(`/financeiro/empresas/${r.id}`);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {field("name", tr("Nome da empresa"), { required: true, maxLength: 120 })}
        {field("cnpj", tr("CNPJ (opcional)"), { maxLength: 18 }, formatCnpj(company?.cnpj ?? null))}
        {field("contactName", tr("Pessoa de contato"), { maxLength: 80 })}
        {field("phone", tr("Telefone"), { maxLength: 30 })}
        {field("email", tr("E-mail"), { maxLength: 120 })}
        {field("address", tr("Endereço (rua, número, bairro)"), { maxLength: 160 })}
        {field("city", tr("Cidade"), { maxLength: 80 })}
        {field("state", tr("Estado"), { maxLength: 30 })}
        {field("termDays", tr("Prazo para pagar (dias)"), { type: "number", min: 0, max: 365 }, String(company?.termDays ?? 30))}
        <label className="block">
          <span className="text-xs text-zinc-500">{tr("Limite (R$, vazio = sem limite)")}</span>
          <input className="field" name="creditLimit" inputMode="decimal" defaultValue={company?.creditLimitCents ? centsToInput(company.creditLimitCents) : ""} />
          <FieldError messages={state.fieldErrors?.creditLimit} />
        </label>
        {field("notes", tr("Observações"), { maxLength: 500 })}
        {company && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={company.active} /> {tr("Ativa")}
          </label>
        )}
      </div>
      <FormMessage error={state.error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={pending}>{tr("Salvar empresa")}</button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancelar")}</button>
      </div>
    </form>
  );
}
