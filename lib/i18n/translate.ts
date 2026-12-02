// ================================================================
// TRADUÇÃO (sem dependências: servidor e tela)
// ================================================================
//
// O texto em português é a própria "chave": t("Mapa de quartos").
// Em inglês/espanhol, procuramos no dicionário; se não houver tradução,
// mostramos o português (nunca uma tela vazia).
//
// Partes variáveis usam {0}, {1}...: t("Quarto {0}", [numero]).

export type Dict = Record<string, string>;
export type TFunction = (text: string | number | null | undefined, params?: unknown[]) => string;

export function translate(dict: Dict | null, text: string | number | null | undefined, params?: unknown[]): string {
  if (text === null || text === undefined) return "";
  const s = String(text);
  let out = s;
  if (dict) out = dict[s] ?? dict[s.trim()] ?? s;
  if (params && params.length) out = out.replace(/\{(\d+)\}/g, (_, i) => String(params[Number(i)] ?? ""));
  return plural(out);
}

// "3 reserva(s)" vira "3 reservas" e "1 reserva(s)" vira "1 reserva", pelo
// número que vem antes. Sem número antes, o texto fica como está.
export function plural(text: string): string {
  if (!/\((s|es|ns|ren)\)/.test(text)) return text;
  let count: string | null = null;
  return text.replace(/(\d[\d.,]*)|(m?)\((s|es|ns|ren)\)/g, (all, num, m, end) => {
    if (num) {
      count = num.replace(/[.,]+$/, "");
      return all;
    }
    if (count === null) return all;
    if (count === "1") return m;
    return end === "ns" ? end : m + end;
  });
}

export function makeT(dict: Dict | null): TFunction {
  return (text, params) => translate(dict, text, params);
}
