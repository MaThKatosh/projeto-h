import { describe, expect, it } from "vitest";
import {
  buildReceipt,
  chargeSchema,
  effectiveCheckOut,
  folioTotals,
  issFor,
  nightsToPost,
  paymentSchema,
  refundSchema,
  reverseSchema,
  vehicleOnNight,
} from "@/lib/folio/rules";

describe("saldo da conta", () => {
  it("cobranças menos pagamentos", () => {
    const t = folioTotals([
      { kind: "COBRANCA", amountCents: 21000 },
      { kind: "COBRANCA", amountCents: 1050 },
      { kind: "PAGAMENTO", amountCents: 20000 },
    ]);
    expect(t).toEqual({ charges: 22050, payments: 20000, balance: 2050 });
  });

  it("estorno (valor negativo) anula o lançamento original", () => {
    const t = folioTotals([
      { kind: "COBRANCA", amountCents: 21000 },
      { kind: "COBRANCA", amountCents: 21000 },
      { kind: "COBRANCA", amountCents: -21000 },
    ]);
    expect(t.balance).toBe(21000);
  });

  it("pagamento a mais vira crédito; devolução zera", () => {
    expect(folioTotals([{ kind: "COBRANCA", amountCents: 100 }, { kind: "PAGAMENTO", amountCents: 150 }]).balance).toBe(-50);
    expect(
      folioTotals([
        { kind: "COBRANCA", amountCents: 100 },
        { kind: "PAGAMENTO", amountCents: 150 },
        { kind: "PAGAMENTO", amountCents: -50 },
      ]).balance
    ).toBe(0);
  });
});

describe("diárias a lançar", () => {
  it("lista as noites que faltam, pulando as já lançadas", () => {
    expect(nightsToPost("2026-11-10", "2026-11-13", new Set(["2026-11-11"]))).toEqual(["2026-11-10", "2026-11-12"]);
  });

  it("nada a lançar quando o fim é antes do começo", () => {
    expect(nightsToPost("2026-11-12", "2026-11-12", new Set())).toEqual([]);
  });

  it("saída efetiva: antecipada encurta, mínimo uma noite", () => {
    expect(effectiveCheckOut("2026-11-10", "2026-11-15", "2026-11-12")).toBe("2026-11-12");
    expect(effectiveCheckOut("2026-11-12", "2026-11-15", "2026-11-12")).toBe("2026-11-13");
    expect(effectiveCheckOut("2026-11-10", "2026-11-12", "2026-11-14")).toBe("2026-11-12");
  });

  it("ISS sobre a diária, arredondado em centavos", () => {
    expect(issFor(21000, true, 500)).toBe(1050);
    expect(issFor(19999, true, 500)).toBe(1000);
    expect(issFor(21000, false, 500)).toBe(0);
  });

  it("veículo conta na noite em que estava na garagem", () => {
    expect(vehicleOnNight("2026-11-12", null, "2026-11-12")).toBe(true);
    expect(vehicleOnNight("2026-11-12", "2026-11-12", "2026-11-12")).toBe(false);
    expect(vehicleOnNight("2026-11-13", null, "2026-11-12")).toBe(false);
  });
});

describe("formulários da conta", () => {
  it("cobrança manual: diária não pode ser lançada à mão", () => {
    expect(chargeSchema.safeParse({ category: "DIARIA", description: "x", quantity: 1, unit: "10" }).success).toBe(false);
    const ok = chargeSchema.safeParse({ category: "LAVANDERIA", description: "2 camisas", quantity: 2, unit: "15,00" });
    expect(ok.success && ok.data.unit).toBe(1500);
  });

  it("pagamento precisa de valor positivo", () => {
    expect(paymentSchema.safeParse({ method: "PIX", amount: "0" }).success).toBe(false);
    expect(paymentSchema.safeParse({ method: "PIX", amount: "220,50" }).success).toBe(true);
  });

  it("estorno e devolução exigem motivo", () => {
    expect(reverseSchema.safeParse("erro").success).toBe(false);
    expect(reverseSchema.safeParse("diária em duplicidade").success).toBe(true);
    expect(refundSchema.safeParse({ method: "DINHEIRO", amount: "10", reason: "" }).success).toBe(false);
  });
});

describe("comprovante provisório", () => {
  const base = { category: null, method: null, cardBrand: null, description: "x", quantity: 1, unitCents: null, reference: null, installments: null, isRefund: false, businessDate: "2026-12-02", reversalOfId: null, reversedAt: null };
  const charge = (id: string, amountCents: number, extra = {}) => ({ ...base, id, kind: "COBRANCA" as const, amountCents, ...extra });
  const pay = (id: string, amountCents: number, extra = {}) => ({ ...base, id, kind: "PAGAMENTO" as const, method: "PIX" as const, amountCents, ...extra });
  const sent = (amountCents: number) => ({ ...base, id: "s", kind: "PENDENTE" as const, amountCents });

  it("sem lançamento (ou só estornados) não há comprovante", () => {
    expect(buildReceipt([], []).empty).toBe(true);
    expect(buildReceipt([charge("a", 100, { reversedAt: "2026-12-02" }), charge("b", -100, { reversalOfId: "a" })], []).empty).toBe(true);
  });

  it("um lançamento já basta; o estornado não aparece", () => {
    const c = buildReceipt([charge("a", 100), charge("b", 50, { reversedAt: "x" }), charge("c", -50, { reversalOfId: "b" }), pay("p", 30)], []);
    expect(c.charges.map((e) => e.id)).toEqual(["a"]);
    expect(c).toMatchObject({ empty: false, charged: 100, paid: 30, due: 70, waived: 0 });
  });

  it("pagamento adiantado vira crédito e devolução abate", () => {
    expect(buildReceipt([pay("p", 100)], []).due).toBe(-100);
    expect(buildReceipt([pay("p", 100), pay("d", -40, { isRefund: true })], [])).toMatchObject({ paid: 60, due: -60 });
  });

  it("conta pendente: aberta é devida, recebida conta como paga, baixada não é devida", () => {
    const entries = [charge("a", 100), pay("p", 40), sent(60)];
    const got = [{ id: "x", method: "PIX" as const, cardBrand: null, amountCents: 20, reference: null, businessDate: "2026-12-02" }];
    expect(buildReceipt(entries, [{ number: 1, status: "ABERTA", remainingCents: 40, payments: got }])).toMatchObject({ paid: 60, due: 40, waived: 0 });
    expect(buildReceipt(entries, [{ number: 1, status: "BAIXADA", remainingCents: 0, payments: got }])).toMatchObject({ paid: 60, due: 0, waived: 40 });
  });
});
