"use client";

import { Rich } from "@/components/icon";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useT } from "@/components/i18n";
import { dateTime } from "@/components/time";
import { formatDate, isDateStr } from "@/lib/dates";
import type { SiteLogRow, TokenInfo } from "@/lib/integrations/service";
import { revokeTokenAction, rotateTokenAction } from "./actions";

// Site do próprio hotel (hotel.com.br): as reservas feitas lá entram aqui.
export function SiteSection({ info, origin, log }: { info: TokenInfo; origin: string; log: SiteLogRow[] }) {
  const tr = useT();
  const [token, setToken] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const address = `${origin}/api/integracoes/site`;

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold"><Rich text={tr("🏨 Site do hotel")} /></h2>
      <p className="text-sm">{tr("As reservas feitas no site do seu hotel entram aqui sozinhas. Passe o endereço e a chave para quem cuida do site.")}</p>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>{tr("Clique em “Ligar o site” e copie a chave.")}</li>
        <li>{tr("No formulário de reserva do site, ative o “webhook” (aviso automático) e cole o endereço abaixo.")}</li>
        <li>{tr("Faça uma reserva de teste no site: ela aparece na lista abaixo e em Reservas.")}</li>
      </ol>
      <dl className="grid gap-1 rounded-lg bg-zinc-50 p-3 text-xs sm:grid-cols-[auto_1fr]">
        <dt className="text-zinc-500">{tr("Endereço (POST)")}</dt>
        <dd className="font-mono break-all">{address}</dd>
        <dt className="text-zinc-500">{tr("Campos obrigatórios")}</dt>
        <dd>{tr("nome, entrada, saida, tipo de quarto")}</dd>
        <dt className="text-zinc-500">{tr("Campos opcionais")}</dt>
        <dd>{tr("email, telefone, adultos, criancas, valor total, codigo, status, mensagem")}</dd>
        <dt className="text-zinc-500">{tr("Chave")}</dt>
        <dd>{info ? tr("ativa, termina em …{0} (criada em {1})", [info.last4, new Date(info.createdAt).toLocaleDateString("pt-BR")]) : tr("nenhuma — o site está desligado")}</dd>
      </dl>
      <p className="text-xs text-zinc-500">{tr("O sistema precisa estar acessível pela internet (instalação na nuvem). Reservas antigas do site: exporte em CSV e use")}{" "}
        <Link href="/reservas/importar" className="text-blue-700 underline">{tr("Reservas → Importar do portal")}</Link>.</p>
      {token && (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          <div className="font-semibold">{tr("Copie agora: a chave não aparece de novo.")}</div>
          <code className="block font-mono text-xs break-all select-all">{token}</code>
          <div className="text-xs">{tr("Se o site só aceita um endereço (sem cabeçalho), use este:")}</div>
          <code className="block font-mono text-xs break-all select-all">{address}?chave={token}</code>
          <div className="text-xs text-amber-900">{tr("Nunca coloque a chave na página que o visitante vê: só na configuração interna do site.")}</div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() => {
            if (info && !confirm(tr("Gerar uma chave nova? A atual para de funcionar na hora."))) return;
            start(async () => setToken(await rotateTokenAction("site")));
          }}
        >
          {info ? tr("Gerar chave nova") : tr("Ligar o site (gerar chave)")}
        </button>
        {info && (
          <button
            type="button"
            className="btn-secondary text-red-700"
            disabled={pending}
            onClick={() => {
              if (!confirm(tr("Desligar o site? As reservas feitas lá deixam de entrar aqui."))) return;
              start(async () => {
                await revokeTokenAction("site");
                setToken(null);
              });
            }}
          >
            {tr("Desligar")}
          </button>
        )}
      </div>
      {log.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold">{tr("Últimas recebidas do site")}</h3>
          <ul className="divide-y divide-zinc-100 text-sm">
            {log.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-2 py-1">
                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${r.action === "erro" ? "bg-red-100 text-red-700" : r.action === "ignorar" ? "bg-zinc-100 text-zinc-600" : "bg-emerald-100 text-emerald-800"}`}>
                  {r.action === "erro" ? tr("Não entrou") : r.action === "ignorar" ? tr("Repetida") : r.action === "cancelar" ? tr("Cancelada") : tr("Entrou")}
                </span>
                <span className="text-xs text-zinc-500">{dateTime(r.at)}</span>
                <span>{r.name || "—"}{isDateStr(r.checkIn) && isDateStr(r.checkOut) ? ` · ${formatDate(r.checkIn)}–${formatDate(r.checkOut)}` : ""}{r.roomType ? ` · ${r.roomType}` : ""}</span>
                {r.reservationId && <Link className="text-blue-700 underline" href={`/reservas/${r.reservationId}`}>{tr("reserva nº {0}", [r.number])}</Link>}
                {r.reason && <span className="text-xs text-zinc-500">{tr(r.reason)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
