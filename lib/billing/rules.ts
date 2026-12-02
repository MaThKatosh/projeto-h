import { z } from "zod";
import { isDateStr, type DateStr } from "@/lib/dates";
import { parseBRL } from "@/lib/money";

// ================================================================
// REGRAS DO FATURAMENTO PARA EMPRESAS (sem dependências do servidor)
// ================================================================

// Só letras e números, maiúsculas (o CNPJ novo também tem letras).
export const cleanCnpj = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "");

export function validCnpj(input: string): boolean {
  const c = cleanCnpj(input);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const digit = (len: number) => {
    let sum = 0;
    let weight = 2;
    for (let i = len - 1; i >= 0; i--) {
      sum += (c.charCodeAt(i) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(c[12]) && digit(13) === Number(c[13]);
}

export function formatCnpj(c: string | null): string {
  return c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : (c ?? "");
}

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const companySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da empresa.").max(120),
  cnpj: z
    .string()
    .nullish()
    .transform((v) => cleanCnpj(v ?? "") || null)
    .refine((v) => v === null || validCnpj(v), "CNPJ inválido. Confira os números."),
  contactName: text(80),
  phone: text(30),
  email: text(120).refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  address: text(160),
  city: text(80),
  state: text(30),
  notes: text(500),
  termDays: z.coerce.number({ error: "Informe o prazo em dias." }).int("Informe o prazo em dias.").min(0, "Informe o prazo em dias.").max(365, "Prazo máximo: 365 dias."),
  creditLimit: z
    .string()
    .nullish()
    .transform((v, ctx) => {
      const c = v?.trim() ? parseBRL(v) : 0;
      if (c === null || c < 0 || c > 1_000_000_000) {
        ctx.addIssue({ code: "custom", message: "Valor inválido." });
        return z.NEVER;
      }
      return c;
    }),
  active: z.boolean(),
});

export const billSchema = z.object({
  companyId: z.uuid("Escolha a empresa."),
  entryIds: z.array(z.uuid()).min(1, "Marque o que a empresa vai pagar.").max(500),
  note: text(80),
  overLimit: z.boolean().optional(),
});

export const invoiceSchema = z.object({
  billIds: z.array(z.uuid()).min(1, "Marque pelo menos uma estadia.").max(500),
  dueDate: z.string().refine(isDateStr, "Informe o vencimento."),
  notes: text(500),
});

export const reasonSchema = z.string().trim().min(5, "Explique o motivo.").max(300);

export type InvoiceState = "ABERTA" | "VENCIDA" | "PAGA" | "CANCELADA" | "BAIXADA";

export function invoiceState(status: "ABERTA" | "PAGA" | "CANCELADA" | "BAIXADA", dueDate: DateStr, today: DateStr): InvoiceState {
  return status === "ABERTA" && dueDate < today ? "VENCIDA" : status;
}

export const INVOICE_STATE: Record<InvoiceState, { label: string; cls: string }> = {
  ABERTA: { label: "Em aberto", cls: "bg-amber-100 text-amber-800" },
  VENCIDA: { label: "Vencida", cls: "bg-red-100 text-red-800" },
  PAGA: { label: "Paga", cls: "bg-emerald-100 text-emerald-800" },
  CANCELADA: { label: "Cancelada", cls: "bg-zinc-200 text-zinc-700" },
  BAIXADA: { label: "Baixada (perda)", cls: "bg-zinc-200 text-zinc-700" },
};
