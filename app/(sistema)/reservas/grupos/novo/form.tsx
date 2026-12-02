"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/i18n";
import { FieldError, FormMessage } from "@/components/field-error";
import { centsToInput } from "@/lib/money";
import { SOURCE_LABEL, SOURCES } from "@/lib/reservations/rules";
import type { RatePlanView } from "@/lib/rates/service";
import type { FieldErrors } from "@/lib/auth/validation";
import { availabilityAction } from "../../actions";
import { createGroupAction } from "../actions";

type Type = { id: string; name: string; capacity: number };

export function GroupForm({ today, tomorrow, plans, types }: { today: string; tomorrow: string; plans: RatePlanView[]; types: Type[] }) {
  const tr = useT();
  const router = useRouter();
  const [dates, setDates] = useState({ checkIn: today, checkOut: tomorrow });
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const priceOf = (plan: string, type: string) => {
    const c = plans.find((p) => p.id === plan)?.prices[type];
    return c ? centsToInput(c) : "";
  };
  const [rooms, setRooms] = useState(() => types.map((t) => ({ roomTypeId: t.id, quantity: "0", daily: priceOf(plans[0]?.id ?? "", t.id) })));
  const [free, setFree] = useState<Record<string, number>>({});
  const [state, setState] = useState<{ error?: string; fieldErrors?: FieldErrors }>({});
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    availabilityAction(dates.checkIn, dates.checkOut).then((l) => live && setFree(Object.fromEntries(l.map((a) => [a.roomTypeId, a.free])))).catch(() => {});
    return () => {
      live = false;
    };
  }, [dates]);

  const err = (k: string) => <FieldError messages={state.fieldErrors?.[k]} />;
  const total = rooms.reduce((s, r) => s + (Number(r.quantity) || 0), 0);
  return (
    <form
      className="card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        start(async () => {
          const r = await createGroupAction({ ...data, ...dates, ratePlanId: planId, rooms });
          if (!r.ok) return setState({ error: r.error, fieldErrors: r.fieldErrors });
          router.push(`/reservas/grupos/${r.id}`);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="sm:col-span-2"><span className="text-xs text-zinc-500">{tr("Nome do grupo")}</span><input className="field" name="name" maxLength={80} required />{err("name")}</label>
        <label><span className="text-xs text-zinc-500">{tr("Responsável")}</span><input className="field" name="contactName" maxLength={80} /></label>
        <label><span className="text-xs text-zinc-500">{tr("Telefone")}</span><input className="field" name="contactPhone" maxLength={30} /></label>
        <label><span className="text-xs text-zinc-500">{tr("Entrada")}</span><input type="date" className="field" name="checkInDate" min={today} value={dates.checkIn} onChange={(e) => setDates({ ...dates, checkIn: e.target.value })} required />{err("checkIn")}</label>
        <label><span className="text-xs text-zinc-500">{tr("Saída")}</span><input type="date" className="field" name="checkOutDate" min={dates.checkIn} value={dates.checkOut} onChange={(e) => setDates({ ...dates, checkOut: e.target.value })} required />{err("checkOut")}</label>
        <label>
          <span className="text-xs text-zinc-500">{tr("Tarifa")}</span>
          <select
            className="field"
            value={planId}
            onChange={(e) => {
              setPlanId(e.target.value);
              setRooms((l) => l.map((r) => ({ ...r, daily: priceOf(e.target.value, r.roomTypeId) || r.daily })));
            }}
          >
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {err("ratePlanId")}
        </label>
        <label><span className="text-xs text-zinc-500">{tr("Origem")}</span><select className="field" name="source" defaultValue="TELEFONE">{SOURCES.map((s) => <option key={s} value={s}>{tr(SOURCE_LABEL[s])}</option>)}</select></label>
      </div>

      <div>
        <h2 className="font-semibold">{tr("Quartos")} ({total})</h2>
        {err("rooms")}
        <div className="mt-2 space-y-2">
          {types.map((t, i) => (
            <div key={t.id} className="grid grid-cols-2 items-end gap-2 rounded-lg bg-zinc-50 p-2 sm:grid-cols-4">
              <div className="col-span-2 self-center">
                <b>{t.name}</b>
                <span className="block text-xs text-zinc-500">{free[t.id] === undefined ? "" : tr("{0} livres nessas datas", [Math.max(0, free[t.id])])}</span>
              </div>
              <label><span className="text-xs text-zinc-500">{tr("Quantidade")}</span><input type="number" min={0} max={60} className="field" name={`qtd-${i}`} value={rooms[i].quantity} onChange={(e) => setRooms((l) => l.map((r, k) => (k === i ? { ...r, quantity: e.target.value } : r)))} /></label>
              <label><span className="text-xs text-zinc-500">{tr("Diária (R$)")}</span><input className="field" inputMode="decimal" name={`diaria-${i}`} value={rooms[i].daily} onChange={(e) => setRooms((l) => l.map((r, k) => (k === i ? { ...r, daily: e.target.value } : r)))} /></label>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className="text-xs text-zinc-500">{tr("Adultos por quarto (dá para mudar depois)")}</span><input type="number" min={1} max={20} className="field" name="adults" defaultValue={2} />{err("adults")}</label>
        <label><span className="text-xs text-zinc-500">{tr("Observações")}</span><input className="field" name="notes" maxLength={500} /></label>
        <label className="sm:col-span-2"><span className="text-xs text-zinc-500">{tr("Nome do hóspede de cada quarto, um por linha (opcional)")}</span><textarea className="field" name="names" rows={4} /></label>
      </div>
      <FormMessage error={state.error} />
      <button className="btn-primary" disabled={pending || total === 0}>{pending ? tr("Salvando...") : tr("Criar grupo")}</button>
    </form>
  );
}
