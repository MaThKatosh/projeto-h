import { z } from "zod";
import { parseBRL } from "@/lib/money";

// ================================================================
// REGRAS DO CAIXA (sem dependências do servidor)
// ================================================================

const value = (min: number) =>
  z.string().transform((v, ctx) => {
    const c = parseBRL(v);
    if (c === null || c < min || c > 100_000_000) {
      ctx.addIssue({ code: "custom", message: min > 0 ? "Informe um valor maior que zero. Ex.: 50,00" : "Valor inválido." });
      return z.NEVER;
    }
    return c;
  });

export const openSchema = z.object({ opening: value(0) });
export const moveSchema = z.object({
  kind: z.enum(["ENTRADA", "SAIDA"]),
  amount: value(1),
  reason: z.string().trim().min(3, "Diga o motivo.").max(200),
});
export const closeSchema = z.object({
  counted: value(0),
  note: z.string().trim().max(300).nullish().transform((v) => v || null),
});

// Quanto dinheiro deve haver na gaveta.
export function expectedCash(t: { opening: number; received: number; entries: number; exits: number }) {
  return t.opening + t.received + t.entries - t.exits;
}
