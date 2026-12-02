import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { closeSchema, expectedCash, moveSchema } from "@/lib/cash/rules";
import { groupSchema, roomDue, splitPayment } from "@/lib/groups/rules";
import { can } from "@/lib/permissions";

// o programa do Windows é CommonJS
import cofre from "../apps/programa/src/cofre.js";

describe("caixa", () => {
  it("soma o que deve haver na gaveta", () => {
    expect(expectedCash({ opening: 10000, received: 5000, entries: 2000, exits: 7000 })).toBe(10000);
  });
  it("valida valores", () => {
    expect(closeSchema.parse({ counted: "0,00" }).counted).toBe(0);
    expect(moveSchema.safeParse({ kind: "SAIDA", amount: "0,00", reason: "banco" }).success).toBe(false);
    expect(moveSchema.safeParse({ kind: "SAIDA", amount: "1,00", reason: "" }).success).toBe(false);
  });
  it("permissões", () => {
    expect(can("RECEPCAO", "cash.use")).toBe(true);
    expect(can("RECEPCAO", "cash.manage")).toBe(false);
    expect(can("GERENTE", "cash.manage")).toBe(true);
  });
});

describe("grupo", () => {
  const rooms = [
    { id: "a", balance: 100, forecast: 200 },
    { id: "b", balance: -50, forecast: 200 },
    { id: "c", balance: 30, forecast: 0 },
  ];
  it("paga primeiro o que já está na conta", () => {
    expect(splitPayment(130, rooms)).toEqual({ parts: [{ id: "a", cents: 100 }, { id: "c", cents: 30 }], left: 0 });
  });
  it("sinal que o quarto já tem cobre as noites dele", () => {
    const due = rooms.reduce((t, r) => t + roomDue(r), 0);
    expect(due).toBe(480);
    const { parts, left } = splitPayment(due, rooms);
    expect(left).toBe(0);
    expect(parts.find((p) => p.id === "b")?.cents).toBe(150);
    expect(parts.reduce((t, p) => t + p.cents, 0)).toBe(480);
  });
  it("valida quartos e datas", () => {
    const id = "3f1c2f4e-8a1b-4c2d-9e3f-0a1b2c3d4e5f";
    const ok = { name: "Excursão", checkIn: "2026-12-10", checkOut: "2026-12-12", ratePlanId: id, adults: 2, names: "Ana Maria\n\n  João Silva ", rooms: [{ roomTypeId: id, quantity: "2", daily: "250,00" }, { roomTypeId: id, quantity: "0", daily: "" }] };
    const r = groupSchema.parse(ok);
    expect(r.rooms).toEqual([{ roomTypeId: id, quantity: 2, daily: 25000 }]);
    expect(r.names).toEqual(["Ana Maria", "João Silva"]);
    expect(groupSchema.safeParse({ ...ok, checkOut: "2026-12-10" }).success).toBe(false);
    expect(groupSchema.safeParse({ ...ok, rooms: [{ roomTypeId: id, quantity: "61", daily: "1,00" }] }).success).toBe(false);
    expect(groupSchema.safeParse({ ...ok, rooms: [] }).success).toBe(false);
  });
});

describe("cópia com senha", () => {
  it("abre só com a senha certa e recusa arquivo mexido", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cofre-"));
    const [a, b, c] = ["a", "b", "c"].map((n) => path.join(dir, n));
    try {
      fs.writeFileSync(a, Buffer.alloc(300_000, 7));
      const k = await cofre.novaSenha("senha de teste");
      await cofre.tranca(a, b, k);
      expect(cofre.trancado(b)).toBe(true);
      expect(cofre.trancado(a)).toBe(false);
      const sal = cofre.salDe(b);
      await cofre.destranca(b, c, await cofre.chaveDe("senha de teste", sal));
      expect(fs.readFileSync(c).equals(fs.readFileSync(a))).toBe(true);
      await expect(cofre.destranca(b, c, await cofre.chaveDe("outra", sal))).rejects.toThrow("senha");
      expect(fs.existsSync(c)).toBe(false);
      const x = fs.readFileSync(b);
      x[1000] ^= 1;
      fs.writeFileSync(b, x);
      await expect(cofre.destranca(b, c, Buffer.from(k.chave, "hex"))).rejects.toThrow("estragado");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
