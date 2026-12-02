import { createHash } from "node:crypto";
import { nightsBetween } from "@/lib/dates";
import { ALIASES, int, isCancelled, norm, parseDate, parseMoney, type ExternalReservation } from "@/lib/integrations/parse";

// ================================================================
// RESERVA VINDA DO SITE DO HOTEL — leitura (sem banco)
// Cada site manda de um jeito (formulário do WordPress, webhook, JSON
// próprio). Aqui achamos os campos pelo nome, em português ou inglês.
// ================================================================

// "form_fields[data_entrada]" → "data entrada"; "your-name" → "your name"
function key(raw: string): string {
  const inner = raw.match(/\[([^\]]+)\]\s*$/)?.[1] ?? raw;
  return norm(inner.replace(/([a-z])([A-Z])/g, "$1 $2"));
}

// Junta tudo num mapa simples de nome → texto.
export function flatten(body: unknown, out: Record<string, string> = {}, depth = 0): Record<string, string> {
  if (!body || typeof body !== "object" || depth > 5) return out;
  const put = (k: string, v: unknown) => {
    const n = key(k);
    const s = String(v).trim();
    if (n && s && out[n] === undefined) out[n] = s.slice(0, 1000);
  };
  for (const [k, v] of Object.entries(body as Record<string, unknown>).slice(0, 200)) {
    if (v === null || v === undefined) continue;
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      // Campo no estilo Elementor/WPForms: { id, title, value }
      if ("value" in o && (typeof o.value === "string" || typeof o.value === "number")) {
        for (const name of [o.title, o.label, o.name, o.id, k]) if (typeof name === "string") put(name, o.value);
      } else flatten(o, out, depth + 1);
    } else put(k, v);
  }
  return out;
}

const pick = (f: Record<string, string>, name: string): string => {
  for (const a of ALIASES[name]) if (f[a] !== undefined) return f[a];
  return "";
};

export function parseSiteReservation(body: unknown): { data: ExternalReservation; error?: undefined } | { error: string; data?: undefined } {
  const f = flatten(body);
  const guestName = (pick(f, "guest") || pick(f, "booker")).replace(/\s+/g, " ").slice(0, 120);
  if (guestName.length < 3) return { error: "faltou o nome do hóspede (campo “nome”)" };
  const checkIn = parseDate(pick(f, "checkIn"));
  const checkOut = parseDate(pick(f, "checkOut"));
  if (!checkIn) return { error: "faltou a data de entrada, ou está ilegível (campo “entrada”)" };
  if (!checkOut) return { error: "faltou a data de saída, ou está ilegível (campo “saida”)" };
  if (nightsBetween(checkIn, checkOut) < 1) return { error: "a saída não é depois da entrada" };

  const email = pick(f, "email").slice(0, 120) || null;
  const phone = pick(f, "phone").slice(0, 30) || null;
  const roomTypeLabel = pick(f, "roomType").slice(0, 80);
  // Sem número próprio do site: um código fixo para este pedido, para o mesmo
  // envio repetido não virar duas reservas.
  const code =
    pick(f, "code").slice(0, 40) ||
    "S" + createHash("sha256").update([guestName, email, phone, checkIn, checkOut, roomTypeLabel].join("|").toLowerCase()).digest("hex").slice(0, 10).toUpperCase();
  const adults = pick(f, "adults") || pick(f, "people");
  const cents = f["total cents"] ? int(f["total cents"], 0) : null;
  const total = pick(f, "total");
  return {
    data: {
      externalCode: code,
      cancelled: isCancelled(pick(f, "status")),
      guestName,
      email,
      phone,
      country: pick(f, "country").slice(0, 40) || null,
      checkIn,
      checkOut,
      adults: Math.min(Math.max(1, int(adults, 1)), 20),
      children: Math.min(int(pick(f, "children"), 0), 20),
      roomTypeLabel,
      totalCents: cents ?? (total ? parseMoney(total) : null),
      rooms: Math.max(1, int(pick(f, "rooms"), 1)),
      notes: pick(f, "notes") || null,
    },
  };
}
