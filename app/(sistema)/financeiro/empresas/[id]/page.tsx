import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/auth/dal";
import { can } from "@/lib/permissions";
import { isUuid } from "@/lib/text";
import { formatDate } from "@/lib/dates";
import { formatBRL } from "@/lib/money";
import { formatCnpj, INVOICE_STATE } from "@/lib/billing/rules";
import { getCompany } from "@/lib/billing/service";
import { LiveRefresher } from "@/components/live-refresher";
import { getT } from "@/lib/i18n/server";
import { CompanyForm } from "../company-form";
import { NewInvoice } from "./new-invoice";

export const dynamic = "force-dynamic";

export default async function EmpresaPage({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getT();
  const { user } = await requirePermission("finance.view");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getCompany(getDb(), id);
  if (!d) notFound();
  const c = d.company;
  const manage = can(user.role, "billing.manage");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/financeiro/empresas" className="text-sm text-blue-700 underline">{tr("← Empresas")}</Link>
          <h1 className="text-2xl font-bold break-words">{c.name}</h1>
          <p className="text-sm text-zinc-500">{[formatCnpj(c.cnpj), c.contactName, c.phone, c.email].filter(Boolean).join(" · ")}</p>
          <p className="text-sm text-zinc-500">
            {tr("Prazo: {0} dia(s)", [c.termDays])} · {c.creditLimitCents ? tr("Limite: {0}", [formatBRL(c.creditLimitCents)]) : tr("Sem limite")} · {tr("Deve hoje: {0}", [formatBRL(d.owed.total)])}
          </p>
          {c.notes && <p className="text-sm text-zinc-500">{c.notes}</p>}
          <LiveRefresher types={["reservations.changed"]} />
        </div>
      </div>
      {manage && <CompanyForm company={c} />}

      <NewInvoice key={d.bills.map((b) => b.id).join()} companyId={c.id} bills={d.bills} today={d.today} defaultDue={d.defaultDue} canManage={manage} />

      <section className="card p-4">
        <h2 className="mb-2 font-semibold">{tr("Faturas")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr className="border-b border-zinc-200">
                <th className="py-2">{tr("Fatura")}</th>
                <th className="py-2">{tr("Emissão")}</th>
                <th className="py-2">{tr("Vencimento")}</th>
                <th className="py-2">{tr("Situação")}</th>
                <th className="py-2 text-right">{tr("Valor")}</th>
                <th className="py-2 text-right">{tr("Recebido")}</th>
              </tr>
            </thead>
            <tbody>
              {d.invoices.map((i) => (
                <tr key={i.id} className="border-b border-zinc-100">
                  <td className="py-2"><Link className="text-blue-700 underline" href={`/financeiro/faturas/${i.id}`}>{tr("nº")} {i.number}</Link></td>
                  <td className="py-2">{formatDate(i.issueDate, true)}</td>
                  <td className="py-2">{formatDate(i.dueDate, true)}</td>
                  <td className="py-2"><span className={`rounded px-2 py-0.5 text-xs font-semibold ${INVOICE_STATE[i.state].cls}`}>{tr(INVOICE_STATE[i.state].label)}</span></td>
                  <td className="py-2 text-right">{formatBRL(i.amountCents)}</td>
                  <td className="py-2 text-right">{formatBRL(i.paidCents)}</td>
                </tr>
              ))}
              {d.invoices.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-zinc-400">{tr("Nenhuma fatura ainda.")}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
