import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/translate";

describe("plurais automáticos", () => {
  it("segue o número que vem antes", () => {
    expect(translate(null, "{0} livre(s)", [1])).toBe("1 livre");
    expect(translate(null, "{0} livre(s)", [12])).toBe("12 livres");
    expect(translate(null, "{0} livre(s)", [0])).toBe("0 livres");
    expect(translate(null, "Lançar {0} item(ns)", [2])).toBe("Lançar 2 itens");
    expect(translate(null, "Lançar {0} item(ns)", [1])).toBe("Lançar 1 item");
    expect(translate({ "{0} criança(s)": "{0} child(ren)" }, "{0} criança(s)", [2])).toBe("2 children");
    expect(translate(null, "2 pessoa(s) e há 1 ficha(s).")).toBe("2 pessoas e há 1 ficha.");
  });
  it("sem número, não mexe", () => expect(translate(null, "hóspede(s)")).toBe("hóspede(s)"));
});
