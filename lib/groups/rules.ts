import { z } from "zod";
import { isDateStr, nightsBetween } from "@/lib/dates";
import { parseBRL } from "@/lib/money";
import { SOURCES } from "@/lib/reservations/rules";

// ================================================================
// REGRAS DAS RESERVAS DE GRUPO (sem dependências do servidor)
// ================================================================

export const MAX_GROUP_ROOMS = 60;
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const groupInfoSchema = z.object({
  name: z.string().trim().min(3, "Informe o nome do grupo.").max(80),
  contactName: text(80),
  contactPhone: text(30),
  notes: text(500),
});

export const groupSchema = groupInfoSchema
  .extend({
    checkIn: z.string().refine(isDateStr, "Data inválida."),
    checkOut: z.string().refine(isDateStr, "Data inválida."),
    ratePlanId: z.uuid("Escolha a tarifa."),
    source: z.enum(SOURCES).default("TELEFONE"),
    adults: z.coerce.number().int().min(1, "Pelo menos 1 adulto.").max(20),
    // um nome por linha, na ordem dos quartos (opcional)
    names: z
      .string()
      .max(8000)
      .default("")
      .transform((v) => v.split(/\r?\n/).map((x) => x.trim().slice(0, 120)).filter((x) => x.length >= 3)),
    rooms: z
      .array(
        z.object({
          roomTypeId: z.uuid(),
          quantity: z.coerce.number().int().min(0).max(MAX_GROUP_ROOMS),
          daily: z.string().transform((v, ctx) => {
            const c = v.trim() ? parseBRL(v) : 0;
            if (c === null || c < 0 || c > 100_000_000) {
              ctx.addIssue({ code: "custom", message: "Valor inválido. Ex.: 250,00" });
              return z.NEVER;
            }
            return c;
          }),
        })
      )
      .max(50)
      .transform((l) => l.filter((r) => r.quantity > 0)),
  })
  .refine((d) => d.checkOut > d.checkIn, { path: ["checkOut"], message: "A saída precisa ser depois da entrada." })
  .refine((d) => nightsBetween(d.checkIn, d.checkOut) <= 90, { path: ["checkOut"], message: "No máximo 90 noites por reserva." })
  .refine((d) => d.rooms.length > 0, { path: ["rooms"], message: "Escolha quantos quartos." })
  .refine((d) => d.rooms.reduce((s, r) => s + r.quantity, 0) <= MAX_GROUP_ROOMS, { path: ["rooms"], message: `No máximo ${MAX_GROUP_ROOMS} quartos por grupo.` });

// Divide um pagamento entre os quartos: primeiro o que já está na conta,
// depois as noites que ainda virão. A soma é sempre igual ao valor pago.
export function splitPayment<T extends { id: string; balance: number; forecast: number }>(amount: number, rooms: T[]) {
  const out = new Map<string, number>();
  let left = amount;
  const give = (id: string, max: number) => {
    const v = Math.min(left, Math.max(0, max));
    if (v > 0) out.set(id, (out.get(id) ?? 0) + v);
    left -= v;
  };
  for (const r of rooms) give(r.id, r.balance);
  // crédito que o quarto já tem (sinal) cobre as noites futuras dele
  for (const r of rooms) give(r.id, r.forecast + Math.min(0, r.balance));
  return { parts: [...out].map(([id, cents]) => ({ id, cents })), left };
}

export const roomDue = (r: { balance: number; forecast: number }) => Math.max(0, r.balance + r.forecast);
