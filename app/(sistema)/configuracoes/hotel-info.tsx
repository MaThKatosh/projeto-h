"use client";

import { useState, useTransition } from "react";
import { useT } from "@/components/i18n";
import { Rich } from "@/components/icon";
import { FieldError, FormMessage } from "@/components/field-error";
import { formatCnpj } from "@/lib/billing/rules";
import type { HotelInfo } from "@/lib/settings";
import type { FieldErrors } from "@/lib/auth/validation";
import { saveHotelInfoAction } from "./actions";

// Diminui a imagem no navegador (no máximo 400 px) antes de enviar.
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const png = c.toDataURL("image/png");
  return png.length < 350_000 ? png : c.toDataURL("image/jpeg", 0.85);
}

export function HotelInfoForm({ info }: { info: HotelInfo }) {
  const tr = useT();
  const [s, setS] = useState({ ...info, cnpj: formatCnpj(info.cnpj) });
  const [pending, start] = useTransition();
  const [state, setState] = useState<{ ok?: string; error?: string; fieldErrors?: FieldErrors }>({});
  const field = (k: keyof HotelInfo, label: string, max: number, cls = "") => (
    <label className={cls}>
      <span className="text-xs text-zinc-500">{label}</span>
      <input className="field" name={`info-${k}`} value={s[k]} maxLength={max} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
      <FieldError messages={state.fieldErrors?.[k]} />
    </label>
  );
  return (
    <form
      className="card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveHotelInfoAction(s);
          setState(r.ok ? { ok: "Dados do hotel salvos." } : { error: r.error, fieldErrors: r.fieldErrors });
        });
      }}
    >
      <div>
        <h2 className="font-semibold"><Rich text={tr("🏨 Dados do hotel nos documentos")} /></h2>
        <p className="text-sm text-zinc-500">{tr("Saem no comprovante, na fatura, na ficha do hóspede e no extrato do grupo. Deixe em branco o que não quiser mostrar.")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {field("legalName", tr("Razão social"), 120, "sm:col-span-2")}
        {field("cnpj", "CNPJ", 18)}
        {field("phone", tr("Telefone"), 40)}
        {field("address", tr("Endereço (rua, número, bairro)"), 160, "sm:col-span-2")}
        {field("city", tr("Cidade"), 80)}
        {field("state", tr("Estado"), 30)}
        {field("zipCode", tr("CEP"), 12)}
        {field("email", tr("E-mail"), 120)}
        {field("website", tr("Site"), 120)}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {s.logo && <img src={s.logo} alt={tr("Logotipo")} className="h-16 max-w-48 rounded border border-zinc-200 bg-white object-contain p-1" />}
        <label className="btn-secondary cursor-pointer">
          {s.logo ? tr("Trocar o logotipo") : tr("Escolher o logotipo")}
          <input
            type="file"
            name="logo"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const logo = await shrink(file);
                setS((p) => ({ ...p, logo }));
              } catch {
                setState({ error: "Não consegui abrir esta imagem. Use PNG ou JPG." });
              }
            }}
          />
        </label>
        {s.logo && <button type="button" className="text-sm text-red-700 underline" onClick={() => setS({ ...s, logo: "" })}>{tr("tirar")}</button>}
        <FieldError messages={state.fieldErrors?.logo} />
      </div>
      <FormMessage error={state.error} success={state.ok} />
      <button className="btn-primary" disabled={pending}>{pending ? tr("Salvando...") : tr("Salvar dados do hotel")}</button>
    </form>
  );
}
