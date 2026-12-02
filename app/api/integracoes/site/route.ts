import { getDb } from "@/lib/db";
import { publish } from "@/lib/realtime";
import { applySiteReservation, checkToken } from "@/lib/integrations/service";

// Site do hotel → sistema. Aceita JSON ou formulário comum.
// A chave (Configurações → Site do hotel) vem no cabeçalho
// "Authorization: Bearer <chave>" ou, se o site não permite cabeçalho,
// em ?chave=<chave> no endereço do webhook. Guia: docs/SITE-DO-HOTEL.md
const MAX_BYTES = 100_000;

export async function POST(request: Request) {
  const db = getDb();
  const inUrl = new URL(request.url).searchParams.get("chave");
  const auth = request.headers.get("authorization") ?? (inUrl ? `Bearer ${inUrl}` : null);
  if (!(await checkToken(db, auth, "site"))) {
    return Response.json({ ok: false, error: "Chave do site inválida." }, { status: 401 });
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return Response.json({ ok: false, error: "Dados demais." }, { status: 413 });
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) {
      body = Object.fromEntries((await new Response(text, { headers: { "content-type": type } }).formData()).entries());
    } else if (type.includes("x-www-form-urlencoded")) {
      body = Object.fromEntries(new URLSearchParams(text).entries());
    } else body = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: "Não entendi os dados. Envie JSON ou formulário." }, { status: 400 });
  }
  try {
    const { status, ...payload } = await db.$transaction((tx) => applySiteReservation(tx, body));
    if (payload.ok && payload.action !== "ignorar") await publish({ type: "reservations.changed" });
    return Response.json(payload, { status });
  } catch (error) {
    console.error("[site] falha ao gravar reserva", error);
    return Response.json({ ok: false, error: "Erro interno. Tente de novo." }, { status: 500 });
  }
}
