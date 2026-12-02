"use client";

import { useEffect, useRef, useState } from "react";

// Mesmos tipos de HotelEvent (lib/realtime.ts).
export const HOTEL_EVENT_TYPES = ["room.updated", "rooms.changed", "housekeeping.changed", "maintenance.changed", "reservations.changed", "restaurant.changed", "requests.changed"] as const;

// Escuta os avisos em tempo real do servidor (/api/eventos).
// `connected` mostra na tela se a ligação está ativa. Quando a conexão
// volta depois de cair, chama onReconnect para a tela se atualizar.

export function useHotelEvents(
  handlers: Record<string, (data: unknown) => void>,
  onReconnect?: () => void
) {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  const reconnectRef = useRef(onReconnect);

  useEffect(() => {
    handlersRef.current = handlers;
    reconnectRef.current = onReconnect;
  });

  useEffect(() => {
    let source: EventSource | null = null;
    let wasDown = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let up = false;

    const open = () => {
      source = new EventSource("/api/eventos");
      source.addEventListener("ready", () => {
        up = true;
        setConnected(true);
        if (wasDown) reconnectRef.current?.();
        wasDown = false;
      });
      for (const type of HOTEL_EVENT_TYPES) {
        source.addEventListener(type, (e) => {
          try {
            handlersRef.current[type]?.(JSON.parse((e as MessageEvent).data));
          } catch {
            // ignora aviso malformado
          }
        });
      }
      source.onerror = () => {
        up = false;
        setConnected(false);
        wasDown = true;
        // Sessão expirada (401) faz o navegador desistir: tentamos de novo
        // e, se o problema for a sessão, a próxima navegação leva ao login.
        if (source?.readyState === EventSource.CLOSED && !stopped) {
          retry = setTimeout(open, 5000);
        }
      };
    };

    open();
    // Plano B: há redes e túneis que não deixam passar avisos ao vivo. Sem eles,
    // a tela se atualiza sozinha de tempos em tempos (só se estiver à vista).
    const poll = setInterval(() => {
      if (up || document.visibilityState !== "visible") return;
      // Sem rede nenhuma não tenta: o Next recarregaria a página inteira e
      // apagaria o que a pessoa está digitando.
      fetch("/api/saude", { cache: "no-store" }).then(
        (r) => r.ok && !up && !stopped && reconnectRef.current?.(),
        () => undefined
      );
    }, 10_000);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(poll);
      source?.close();
    };
  }, []);

  return connected;
}
