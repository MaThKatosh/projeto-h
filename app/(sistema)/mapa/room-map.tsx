"use client";

import { Rich } from "@/components/icon";
import { useMemo, useState } from "react";
import { Door } from "@/components/door";
import { useRouter } from "next/navigation";
import { useHotelEvents } from "@/components/use-hotel-events";
import type { Role } from "@/lib/permissions";
import type { RoomView } from "@/lib/rooms/service";
import { badges, DISPLAY, DISPLAY_ORDER, displayStatus, type DisplayStatus } from "@/lib/rooms/status";
import { RoomPanel } from "./room-panel";
import { formatDate } from "@/lib/dates";

import { useT } from "@/components/i18n";
export type Occupant = { reservationId: string; guestName: string; checkOut: string; arriving: boolean };

type Toast = { id: number; text: string };

export function RoomMap({
  initialRooms,
  role,
  occupants,
  today,
  canSeeReservations,
}: {
  initialRooms: RoomView[];
  role: Role;
  occupants: Record<string, Occupant>;
  today: string;
  canSeeReservations: boolean;
}) {
  const tr = useT();
  const router = useRouter();
  // Atualizações recebidas depois do carregamento. Valem só se forem mais
  // novas que o que veio do servidor (evita "voltar no tempo").
  const [updates, setUpdates] = useState<Record<string, RoomView>>({});
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [filter, setFilter] = useState<DisplayStatus | null>(null);
  const [floor, setFloor] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rooms = useMemo(
    () =>
      initialRooms.map((room) => {
        const update = updates[room.id];
        return update && update.updatedAt > room.updatedAt ? update : room;
      }),
    [initialRooms, updates]
  );

  function applyUpdate(room: RoomView) {
    setUpdates((prev) => ({ ...prev, [room.id]: room }));
  }

  const connected = useHotelEvents(
    {
      "room.updated": (data) => {
        const { room, by } = data as { room: RoomView; by: string };
        applyUpdate(room);
        setFlash((prev) => new Set(prev).add(room.id));
        setTimeout(() => setFlash((prev) => { const next = new Set(prev); next.delete(room.id); return next; }), 2500);
        const id = Date.now() + Math.random();
        setToasts((prev) => [...prev.slice(-3), { id, text: tr("Quarto {0}: {1} — por {2}", [room.number, tr(DISPLAY[displayStatus(room)].label), by]) }]);
        setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
      },
      "rooms.changed": () => router.refresh(),
      "reservations.changed": () => router.refresh(),
    },
    () => router.refresh()
  );

  const counts = useMemo(() => {
    const c = Object.fromEntries(DISPLAY_ORDER.map((s) => [s, 0])) as Record<DisplayStatus, number>;
    for (const room of rooms) c[displayStatus(room)]++;
    return c;
  }, [rooms]);

  const floors = useMemo(() => [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b), [rooms]);
  const occupied = rooms.filter((r) => r.occupancy === "OCUPADO").length;
  const sellable = rooms.length - counts.BLOQUEADO - counts.EM_MANUTENCAO;
  const problems = rooms.filter((r) => r.maintenance === "COM_PROBLEMA").length;

  const visible = rooms.filter(
    (r) =>
      (!filter || displayStatus(r) === filter) &&
      (floor === null || r.floor === floor) &&
      (!search ||
        r.number.toLowerCase().includes(search.trim().toLowerCase()) ||
        (occupants[r.id]?.guestName.toLowerCase().includes(search.trim().toLowerCase()) ?? false))
  );

  const selected = rooms.find((r) => r.id === selectedId) ?? null;

  return (
    <div>
      {/* Cabeçalho com números do dia */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{tr("Mapa de quartos")}</h1>
          <p className="flex items-center gap-2 text-sm text-zinc-500">
            <span className={`inline-block h-2 w-2 rounded-full ${connected ? "bg-emerald-500" : "bg-amber-400"}`} />
            {connected ? tr("Ao vivo — atualiza sozinho") : tr("Atualiza a cada 10 s")}
          </p>
        </div>
        <div className="grid w-full grid-cols-3 gap-2 text-sm md:flex md:w-auto">
          <Stat label={tr("Ocupação")} value={`${sellable ? Math.round((occupied / sellable) * 100) : 0}%`} hint={tr("{0} de {1}", [occupied, sellable])} />
          <Stat label={tr("Prontos p/ vender")} value={String(counts.LIVRE)} />
          <Stat label={tr("Com problema")} value={String(problems)} tone={problems ? "warn" : undefined} />
        </div>
      </div>

      {/* Legenda = filtro */}
      <div className="mb-3 flex gap-2 overflow-x-auto max-md:-mx-4 max-md:px-4 md:flex-wrap">
        {DISPLAY_ORDER.map((status) => {
          const active = filter === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(active ? null : status)}
              aria-pressed={active}
              className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap transition ${
                active ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-400"
              } ${filter && !active ? "opacity-50" : ""}`}
            >
              <span className={`h-3 w-3 rounded-full ${DISPLAY[status].dot}`} />
              {tr(DISPLAY[status].label)}
              <span className="font-bold">{counts[status]}</span>
            </button>
          );
        })}
      </div>

      <div className="mb-5 flex items-stretch max-md:flex-col md:flex-wrap md:items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr("Quarto ou hóspede...")}
          className="field md:max-w-48"
          aria-label={tr("Buscar quarto pelo número")}
        />
        <div className="flex gap-1 overflow-x-auto max-md:-mx-4 max-md:px-4 md:flex-wrap">
          <FloorButton active={floor === null} onClick={() => setFloor(null)}>{tr("Todos os andares")}</FloorButton>
          {floors.map((f) => (
            <FloorButton key={f} active={floor === f} onClick={() => setFloor(f)}>
              {f === 0 ? tr("Térreo") : tr("{0}º andar", [f])}
            </FloorButton>
          ))}
        </div>
        {(filter || floor !== null || search) && (
          <button type="button" className="text-sm text-blue-700 underline" onClick={() => { setFilter(null); setFloor(null); setSearch(""); }}>{tr("Limpar filtros")}</button>
        )}
      </div>

      {rooms.length === 0 && (
        <div className="card p-8 text-center text-zinc-500">{tr("Nenhum quarto cadastrado ainda. Um gerente pode cadastrar em")}{" "}<b>{tr("Cadastro de quartos")}</b>.
        </div>
      )}

      {/* Andares */}
      <div className="space-y-6">
        {floors
          .filter((f) => floor === null || f === floor)
          .map((f) => {
            const list = visible.filter((r) => r.floor === f);
            if (list.length === 0) return null;
            return (
              <section key={f}>
                <h2 className="mb-2 text-sm font-semibold tracking-wide text-zinc-500 uppercase">
                  {f === 0 ? tr("Térreo") : tr("{0}º andar", [f])}
                </h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-x-2 gap-y-3">
                  {list.map((room) => (
                    <RoomCard
                      key={room.id}
                      room={room}
                      occupant={occupants[room.id]}
                      today={today}
                      flashing={flash.has(room.id)}
                      onClick={() => setSelectedId(room.id)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        {rooms.length > 0 && visible.length === 0 && (
          <p className="text-sm text-zinc-500">{tr("Nenhum quarto com esse filtro.")}</p>
        )}
      </div>

      {selected && (
        <RoomPanel room={selected} role={role} occupant={occupants[selected.id]} canSeeReservations={canSeeReservations} onClose={() => setSelectedId(null)} onUpdated={applyUpdate} />
      )}

      {/* Avisos do que outros funcionários mudaram */}
      <div className="pointer-events-none fixed right-4 bottom-20 z-50 flex flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white shadow-lg">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function RoomCard({
  room,
  occupant,
  today,
  flashing,
  onClick,
}: {
  room: RoomView;
  occupant?: Occupant;
  today: string;
  flashing: boolean;
  onClick: () => void;
}) {
  const tr = useT();
  const status = displayStatus(room);
  const d = DISPLAY[status];
  const extra = badges(room);

  // Cor da porta: as classes de fundo/texto da situação (sem a borda).
  const color = d.card.split(" ").filter((c) => !c.startsWith("border")).join(" ");

  return (
    <button
      type="button"
      onClick={onClick}
      title={room.note ?? undefined}
      className="group flex flex-col items-stretch rounded-xl p-1.5 text-center transition hover:-translate-y-0.5 hover:bg-white hover:shadow-md"
    >
      <Door number={room.number} colorClass={color} icon={d.icon} ring={flashing} />
      <span className="mt-1.5 truncate text-xs text-zinc-500">{room.typeName}</span>
      {occupant && !occupant.arriving && room.occupancy === "OCUPADO" ? (
        <span className="min-w-0 text-xs font-semibold text-zinc-800" title={occupant.guestName}>
          <span className="block truncate">{lastName(occupant.guestName)}</span>
          {occupant.checkOut <= today ? <b className="rounded bg-amber-300 px-1 text-amber-950">{tr("sai hoje")}</b> : tr("sai {0}", [formatDate(occupant.checkOut)])}
        </span>
      ) : (
        <span className="text-xs font-semibold text-zinc-700">{tr(d.label)}</span>
      )}
      {occupant?.arriving && (
        <span className="mt-0.5 rounded bg-sky-100 px-1 py-px text-xs font-bold text-sky-800" title={occupant.guestName}><Rich text={tr("➜ chega hoje: {0}", [lastName(occupant.guestName)])} /></span>
      )}
      {extra.length > 0 && (
        <span className="mt-0.5 flex flex-wrap justify-center gap-1">
          {extra.map((b) => (
            <span key={b} className={`rounded px-1 py-px text-xs font-bold ${b.startsWith("⚠") ? "bg-red-100 text-red-700" : "bg-zinc-100 text-zinc-700"}`}>
              <Rich text={tr(b)} />
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" }) {
  const tr = useT();
  return (
    <div className={`card px-3 py-2 md:px-4 ${tone === "warn" ? "border-red-200 bg-red-50" : ""}`}>
      <div className="text-xs text-zinc-500">{tr(label)}</div>
      <div className="text-lg leading-tight font-bold">
        {value} {hint && <span className="text-xs font-normal text-zinc-500">{tr(hint)}</span>}
      </div>
    </div>
  );
}

function FloorButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-10 shrink-0 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap ${active ? "bg-blue-600 text-white" : "bg-white text-zinc-700 hover:bg-zinc-100"}`}
    >
      {children}
    </button>
  );
}

function lastName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0];
}
