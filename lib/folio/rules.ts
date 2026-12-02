import { z } from "zod";
import { addDays, nightsBetween, type DateStr } from "@/lib/dates";
import { parseBRL } from "@/lib/money";

// ================================================================
// REGRAS DA CONTA DO QUARTO (sem dependências do servidor)
// ================================================================

export const CATEGORIES = ["DIARIA", "ISS", "ESTACIONAMENTO", "FRIGOBAR", "RESTAURANTE", "LAVANDERIA", "TELEFONE", "DANOS", "OUTRO"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  DIARIA: "Diária",
  ISS: "ISS",
  ESTACIONAMENTO: "Estacionamento",
  FRIGOBAR: "Frigobar",
  RESTAURANTE: "Restaurante",
  LAVANDERIA: "Lavanderia",
  TELEFONE: "Telefone",
  DANOS: "Danos",
  OUTRO: "Outros",
};

// Lançadas pelo sistema (diárias), não à mão.
export const AUTOMATIC_CATEGORIES: Category[] = ["DIARIA", "ISS", "ESTACIONAMENTO"];
export const MANUAL_CATEGORIES = CATEGORIES.filter((c) => !AUTOMATIC_CATEGORIES.includes(c));

export const METHODS = ["DINHEIRO", "PIX", "CREDITO", "DEBITO", "TRANSFERENCIA"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD: Record<Method, { label: string; icon: string; color: string }> = {
  DINHEIRO: { label: "Dinheiro", icon: "💵", color: "bg-emerald-100 text-emerald-800" },
  PIX: { label: "Pix", icon: "⚡", color: "bg-teal-100 text-teal-800" },
  CREDITO: { label: "Cartão de crédito", icon: "💳", color: "bg-indigo-100 text-indigo-800" },
  DEBITO: { label: "Cartão de débito", icon: "💳", color: "bg-sky-100 text-sky-800" },
  TRANSFERENCIA: { label: "Transferência", icon: "🏦", color: "bg-zinc-100 text-zinc-800" },
};

// ----------------------------------------------------------------
// Saldo
// ----------------------------------------------------------------

// PENDENTE = parte enviada para uma conta pendente; FATURADO = parte que uma
// empresa vai pagar. Abatem o saldo, mas não são recebimento.
export type EntryLike = { kind: "COBRANCA" | "PAGAMENTO" | "PENDENTE" | "FATURADO"; amountCents: number };

export function folioTotals(entries: EntryLike[]) {
  let charges = 0;
  let payments = 0;
  for (const e of entries) {
    if (e.kind === "COBRANCA") charges += e.amountCents;
    else payments += e.amountCents;
  }
  return { charges, payments, balance: charges - payments };
}

// ----------------------------------------------------------------
// Comprovante provisório do hóspede
// ----------------------------------------------------------------

type ReceiptEntry = {
  id: string;
  kind: "COBRANCA" | "PAGAMENTO" | "PENDENTE" | "FATURADO";
  category: Category | null;
  method: Method | null;
  cardBrand: string | null;
  description: string;
  quantity: number;
  unitCents: number | null;
  amountCents: number;
  reference: string | null;
  installments: number | null;
  isRefund: boolean;
  businessDate: DateStr;
  reversalOfId: string | null;
  reversedAt: string | null;
};
type ReceiptPending = {
  number: number;
  status: "ABERTA" | "QUITADA" | "BAIXADA";
  remainingCents: number;
  payments: { id: string; method: Method; cardBrand: string | null; amountCents: number; reference: string | null; businessDate: DateStr }[];
};

// Estornos se anulam: o lançamento e o estorno dele ficam de fora.
export function activeEntries<T extends { reversalOfId: string | null; reversedAt: string | null }>(entries: T[]): T[] {
  return entries.filter((e) => !e.reversalOfId && !e.reversedAt);
}

export function buildReceipt(entries: ReceiptEntry[], pendings: ReceiptPending[]) {
  const active = activeEntries(entries);
  const charges = active.filter((e) => e.kind === "COBRANCA");
  const payments = [
    ...active.flatMap((e) => (e.kind === "PAGAMENTO" && e.method ? [{ ...e, method: e.method, pendingNumber: null as number | null }] : [])),
    // pago depois, pela conta pendente
    ...pendings.flatMap((p) => p.payments.map((x) => ({ ...x, installments: null, isRefund: false, pendingNumber: p.number as number | null }))),
  ];
  const sum = (l: { amountCents: number }[]) => l.reduce((s, x) => s + x.amountCents, 0);
  const charged = sum(charges);
  const paid = sum(payments);
  // Conta pendente em aberto ainda é devida; a que o hotel baixou, não.
  const due = folioTotals(entries).balance + pendings.reduce((s, p) => s + (p.status === "ABERTA" ? p.remainingCents : 0), 0);
  const billed = active.filter((e) => e.kind === "FATURADO");
  return { empty: active.length === 0, charges, payments, billed, charged, paid, waived: charged - paid - sum(billed) - due, due };
}

// ----------------------------------------------------------------
// Diárias
// ----------------------------------------------------------------

// Data de saída efetiva se o hóspede sair HOJE (mesma regra do check-out):
// saída antecipada encurta; mínimo de uma noite.
export function effectiveCheckOut(checkIn: DateStr, checkOut: DateStr, today: DateStr): DateStr {
  if (checkOut <= today) return checkOut;
  return today > checkIn ? today : addDays(checkIn, 1);
}

// Noites de [from, until) que ainda não foram lançadas.
export function nightsToPost(from: DateStr, until: DateStr, posted: Set<DateStr>): DateStr[] {
  const n = Math.max(0, nightsBetween(from, until));
  return Array.from({ length: n }, (_, i) => addDays(from, i)).filter((d) => !posted.has(d));
}

export function issFor(dailyCents: number, chargeIss: boolean, issBasisPoints: number) {
  return chargeIss ? Math.round((dailyCents * issBasisPoints) / 10_000) : 0;
}

// Uma noite, separada em diária e ISS.
// Por fora: o ISS soma à diária. Incluso: o hóspede paga só o preço
// combinado, e o ISS (alíquota sobre esse preço) sai de dentro dele.
export function splitNight(dailyCents: number, chargeIss: boolean, issBasisPoints: number, issIncluded: boolean) {
  const iss = issFor(dailyCents, chargeIss, issBasisPoints);
  return issIncluded ? { daily: dailyCents - iss, iss } : { daily: dailyCents, iss };
}

// Texto com cara de número de cartão? (nunca guardamos)
// No cartão vale a regra dura (12+ dígitos). Nas outras formas, só um
// número solto de 13 a 19 dígitos — o código do Pix tem letras e passa.
export function looksLikeCardNumber(text: string | null | undefined, method?: string): boolean {
  if (!text) return false;
  if (method === "CREDITO" || method === "DEBITO") return /\d{12,}/.test(text.replace(/\D/g, ""));
  return /(?<![a-z0-9])\d{13,19}(?![a-z0-9])/i.test(text.replace(/(?<=\d)[\s.\-/]+(?=\d)/g, ""));
}

export const CARD_NUMBER_ERROR = "Não digite o número do cartão. Use só o NSU ou o código de autorização.";

// Maior valor de um lançamento: R$ 1.000.000,00.
export const MAX_ENTRY_CENTS = 100_000_000;

// Veículo estava na garagem naquela noite? (datas locais "AAAA-MM-DD")
export function vehicleOnNight(enteredDay: DateStr, exitedDay: DateStr | null, night: DateStr) {
  return enteredDay <= night && (exitedDay === null || exitedDay > night);
}

// ----------------------------------------------------------------
// Validação
// ----------------------------------------------------------------

const cents = (min: number) =>
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    const c = parseBRL(v);
    if (c === null || c < min || c > 100_000_000) {
      ctx.addIssue({ code: "custom", message: min > 0 ? "Informe um valor maior que zero. Ex.: 50,00" : "Valor inválido." });
      return z.NEVER;
    }
    return c;
  });

export const chargeSchema = z.object({
  category: z.enum(MANUAL_CATEGORIES as unknown as [Category, ...Category[]], { error: "Escolha o tipo de cobrança." }),
  description: z.string().trim().min(2, "Descreva a cobrança.").max(120),
  quantity: z.coerce.number().int().min(1, "Quantidade mínima 1.").max(999),
  unit: cents(1),
}).refine((d) => d.quantity * d.unit <= MAX_ENTRY_CENTS, { path: ["unit"], message: "Valor total alto demais (máximo R$ 1.000.000,00 por lançamento)." });

export const paymentSchema = z.object({
  method: z.enum(METHODS, { error: "Escolha a forma de pagamento." }),
  amount: cents(1),
  reference: z.string().trim().max(60).optional().transform((v) => v || null),
  installments: z.coerce.number().int().min(1).max(12).optional(),
  // Saldo que a tela mostrava (para perceber mudança feita em outro aparelho).
  expectedBalance: z.number().int().optional(),
  cardBrand: z.string().trim().max(30).optional().transform((v) => v || null),
}).refine((d) => !looksLikeCardNumber(d.reference, d.method), { path: ["reference"], message: CARD_NUMBER_ERROR });

export const refundSchema = z.object({
  method: z.enum(METHODS, { error: "Escolha como devolver." }),
  amount: cents(1),
  reason: z.string().trim().min(3, "Diga o motivo da devolução.").max(200),
});

export const reverseSchema = z.string().trim().min(5, "Explique por que o lançamento está sendo estornado.").max(300);
