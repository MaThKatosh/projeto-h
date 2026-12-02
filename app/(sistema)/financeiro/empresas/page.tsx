import Link from "next/link";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { formatBRL } from "@/lib/money";
import { formatCnpj } from "@/lib/billing/rules";
import { listCompanies } from "@/lib/billing/service";
import { LiveRefresher } from "@/components/live-refresher";
import { getT } from "@/lib/i18n/server";
import { CompanyForm } from "./company-form";

export const dynamic = "force-dynamic";

export default async function EmpresasPage() {
  const tr = await getT();
  const { user } = await requirePermission("finance.view");
  const list = await listCompanies(getDb());
  const sum = (k: "toInvoice" | "invoiced" | "overdue") => list.reduce((s, c) => s + c[k], 0);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/financeiro" className="text-sm text-blue-700 underline">{tr("← Financeiro")}</Link>
        <h1 className="text-2xl font-bold">{tr("Empresas e faturas")}</h1>
        <p className="text-sm text-zinc-500">{tr("Estadias que a empresa paga depois. O recebimento entra no borderô do dia em que for pago.")}</p>
        <LiveRefresher types={["reservations.changed"]} />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Box label={tr("Ainda sem fatura")} value={formatBRL(sum("toInvoice"))} cls="bg-sky-100 text-sky-900" />
        <Box label={tr("Faturado a receber")} value={formatBRL(sum("invoiced"))} cls="bg-amber-100 text-amber-900" />
        <Box label={tr("Vencido")} value={formatBRL(sum("overdue"))} cls={sum("overdue") > 0 ? "bg-red-100 text-red-900" : "bg-emerald-100 text-emerald-900"} />
      </div>
      {can(user.role, "billing.manage") && <CompanyForm />}
      {list.length === 0 && <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-400">{tr("Nenhuma empresa cadastrada.")}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((c) => (
          <Link key={c.id} href={`/financeiro/empresas/${c.id}`} className={`card block p-4 hover:shadow-md ${c.active ? "" : "opacity-60"}`}>
            <div className="font-semibold break-words">{c.name}{!c.active && <span className="ml-2 text-xs font-normal text-zinc-500">{tr("inativa")}</span>}</div>
            <div className="text-xs text-zinc-500">{formatCnpj(c.cnpj)}</div>
            <div className="mt-2 flex flex-wrap gap-x-4 text-sm">
              <span>{tr("Sem fatura:")} <b>{formatBRL(c.toInvoice)}</b></span>
              <span>{tr("A receber:")} <b>{formatBRL(c.invoiced)}</b></span>
              {c.overdue > 0 && <span className="text-red-700">{tr("Vencido:")} <b>{formatBRL(c.overdue)}</b></span>}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Box({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className={`rounded-xl px-4 py-2 ${cls}`}>
      <div className="text-xs">{label}</div>
      <div className="text-xl font-black">{value}</div>
    </div>
  );
}
