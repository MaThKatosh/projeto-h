import { describe, expect, it } from "vitest";
import { cleanCnpj, companySchema, formatCnpj, invoiceState, validCnpj } from "@/lib/billing/rules";
import { buildReceipt } from "@/lib/folio/rules";
import { can } from "@/lib/permissions";

describe("CNPJ", () => {
  it("confere os dígitos", () => {
    expect(validCnpj("11.222.333/0001-81")).toBe(true);
    expect(validCnpj("11.222.333/0001-82")).toBe(false);
    expect(validCnpj("00.000.000/0000-00")).toBe(false);
    expect(validCnpj("123")).toBe(false);
  });
  it("aceita o CNPJ novo, com letras", () => {
    expect(validCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(validCnpj("12.abc.345/01de-35")).toBe(true);
    expect(validCnpj("12.ABC.345/01DE-36")).toBe(false);
  });
  it("formata", () => expect(formatCnpj(cleanCnpj("11.222.333/0001-81"))).toBe("11.222.333/0001-81"));
});

describe("empresa", () => {
  const base = { name: "Empresa X", termDays: "30", active: true };
  it("CNPJ, e-mail e limite são opcionais", () => {
    expect(companySchema.parse({ ...base, cnpj: "", email: "", creditLimit: "" })).toMatchObject({ cnpj: null, email: null, creditLimit: 0 });
    expect(companySchema.parse({ ...base, creditLimit: "1.500,00" }).creditLimit).toBe(150000);
  });
  it("recusa dados errados", () => {
    for (const x of [{ cnpj: "1" }, { email: "abc" }, { creditLimit: "-5" }, { termDays: "-1" }, { name: "" }]) expect(companySchema.safeParse({ ...base, ...x }).success).toBe(false);
  });
});

describe("fatura", () => {
  it("vence no dia seguinte ao vencimento, só se estiver aberta", () => {
    expect(invoiceState("ABERTA", "2026-12-10", "2026-12-10")).toBe("ABERTA");
    expect(invoiceState("ABERTA", "2026-12-10", "2026-12-11")).toBe("VENCIDA");
    expect(invoiceState("PAGA", "2026-12-10", "2026-12-11")).toBe("PAGA");
  });
  it("só gerente e administrador emitem", () => {
    expect(can("GERENTE", "billing.manage")).toBe(true);
    expect(can("RECEPCAO", "billing.manage")).toBe(false);
  });
  it("comprovante: a parte da empresa não é pagamento nem dívida do hóspede", () => {
    const b = { category: null, method: null, cardBrand: null, description: "x", quantity: 1, unitCents: null, reference: null, installments: null, isRefund: false, businessDate: "2026-12-02", reversalOfId: null, reversedAt: null };
    const c = buildReceipt([{ ...b, id: "a", kind: "COBRANCA", amountCents: 100 }, { ...b, id: "f", kind: "FATURADO", amountCents: 70 }], []);
    expect(c).toMatchObject({ charged: 100, paid: 0, due: 30, waived: 0 });
    expect(c.billed).toHaveLength(1);
  });
});
