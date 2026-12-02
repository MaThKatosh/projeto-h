import { describe, expect, it } from "vitest";
import { parseSiteReservation } from "@/lib/integrations/site";
import { chargeSchema, looksLikeCardNumber, paymentSchema, splitNight } from "@/lib/folio/rules";
import { posPaymentSchema } from "@/lib/restaurant/rules";
import { computeTotals } from "@/lib/reservations/rules";
import { cleanSearch, isUuid } from "@/lib/text";
import { toCsv } from "@/lib/reports/engine";

describe("reserva vinda do site do hotel", () => {
  it("entende JSON simples em português", () => {
    const r = parseSiteReservation({ codigo: "W-1", nome: "Ana Lima", entrada: "20/12/2026", saida: "2026-12-23", "tipo de quarto": "Luxo", adultos: "2", "valor total": "R$ 900,00" });
    expect(r.data).toMatchObject({ externalCode: "W-1", guestName: "Ana Lima", checkIn: "2026-12-20", checkOut: "2026-12-23", adults: 2, totalCents: 90000, roomTypeLabel: "Luxo" });
  });
  it("entende formulário do WordPress (Elementor, Contact Form 7) e nomes em inglês", () => {
    const el = parseSiteReservation({ form: { id: "1", name: "Reserva" }, fields: { f1: { id: "f1", title: "Nome completo", value: "Bruno Reis" }, f2: { title: "Data de entrada", value: "2026-12-20" }, f3: { title: "Data de saída", value: "2026-12-21" }, f4: { title: "Quarto", value: "Suíte" } } });
    expect(el.data?.guestName).toBe("Bruno Reis");
    expect(el.data?.roomTypeLabel).toBe("Suíte");
    const br = parseSiteReservation({ "form_fields[nome]": "Caio Melo", "form_fields[data_entrada]": "2026-12-20", "form_fields[data_saida]": "2026-12-22", "form_fields[quarto]": "Luxo" });
    expect(br.data).toMatchObject({ guestName: "Caio Melo", checkOut: "2026-12-22" });
    const en = parseSiteReservation({ "your-name": "John Smith", checkIn: "2026-12-20", checkOut: "2026-12-22", roomType: "Deluxe", guests: 3 });
    expect(en.data).toMatchObject({ guestName: "John Smith", adults: 3 });
  });
  it("mesmo pedido repetido tem o mesmo código", () => {
    const b = { nome: "Ana Lima", email: "a@b.com", entrada: "2026-12-20", saida: "2026-12-21", quarto: "Luxo" };
    expect(parseSiteReservation(b).data?.externalCode).toBe(parseSiteReservation({ ...b }).data?.externalCode);
    expect(parseSiteReservation({ ...b, nome: "Outra Pessoa" }).data?.externalCode).not.toBe(parseSiteReservation(b).data?.externalCode);
  });
  it("diz o que faltou", () => {
    expect(parseSiteReservation({ nome: "Ana Lima" }).error).toContain("entrada");
    expect(parseSiteReservation({ entrada: "2026-12-20" }).error).toContain("nome");
    expect(parseSiteReservation("x").error).toBeTruthy();
    expect(parseSiteReservation({ nome: "Ana Lima", entrada: "2026-12-20", saida: "2026-12-20" }).error).toContain("saída");
  });
});

describe("ISS incluso no preço", () => {
  it("não muda o total, só separa", () => {
    expect(computeTotals({ nights: 3, dailyCents: 20000, chargeIss: true, issBasisPoints: 500, issIncluded: true })).toMatchObject({ lodging: 60000, iss: 3000, total: 60000 });
    expect(splitNight(20000, true, 500, true)).toEqual({ daily: 19000, iss: 1000 });
    expect(splitNight(20000, true, 500, false)).toEqual({ daily: 20000, iss: 1000 });
    expect(splitNight(20000, false, 500, true)).toEqual({ daily: 20000, iss: 0 });
  });
  it("previsão igual ao que é lançado noite a noite", () => {
    for (const daily of [19999, 33333, 12345]) {
      const s = splitNight(daily, true, 333, true);
      expect(s.daily + s.iss).toBe(daily);
      expect(computeTotals({ nights: 7, dailyCents: daily, chargeIss: true, issBasisPoints: 333 }).iss).toBe(7 * s.iss);
    }
  });
});

describe("número de cartão nunca é guardado", () => {
  it("recusa em qualquer forma de pagamento e no restaurante", () => {
    for (const method of ["DINHEIRO", "PIX", "CREDITO", "DEBITO", "TRANSFERENCIA"]) {
      expect(paymentSchema.safeParse({ method, amount: "10,00", reference: "4111 1111 1111 1111" }).success).toBe(false);
      expect(posPaymentSchema.safeParse({ method, amount: "10,00", reference: "4111-1111-1111-1111" }).success).toBe(false);
    }
  });
  it("aceita NSU e o código do Pix", () => {
    expect(looksLikeCardNumber("123456789", "CREDITO")).toBe(false);
    expect(looksLikeCardNumber("E00416968202612021530abCDeFgHiJk", "PIX")).toBe(false);
    expect(paymentSchema.safeParse({ method: "PIX", amount: "10,00", reference: "E00416968202612021530abCDeFgHiJk" }).success).toBe(true);
  });
});

describe("limites e limpeza", () => {
  it("cobrança gigante é recusada", () => {
    expect(chargeSchema.safeParse({ category: "OUTRO", description: "Teste", quantity: 999, unit: "900000,00" }).success).toBe(false);
  });
  it("busca sem caracteres invisíveis e id conferido", () => {
    expect(cleanSearch(" a\u0000na ")).toBe("ana");
    expect(isUuid("x")).toBe(false);
  });
  it("planilha não leva fórmula", () => {
    const csv = toCsv({ columns: [{ key: "a", label: "A", type: "text" }], rows: [{ a: "=1+1" }, { a: "+55 11 99999-0000" }, { a: "@x" }] } as never);
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'@x");
    expect(csv).toContain("\r\n+55 11");
  });
});
