import { formatCnpj } from "@/lib/billing/rules";
import type { HotelInfo } from "@/lib/settings";

// Cabeçalho do hotel nos documentos impressos.
export function HotelHeader({ name, info }: { name: string; info: HotelInfo }) {
  const lines = [
    [info.legalName, info.cnpj && `CNPJ ${formatCnpj(info.cnpj)}`],
    [info.address, [info.city, info.state].filter(Boolean).join("/"), info.zipCode && `CEP ${info.zipCode}`],
    [info.phone, info.email, info.website],
  ].map((l) => l.filter(Boolean).join(" · "));
  return (
    <div className="flex min-w-0 items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {info.logo && <img src={info.logo} alt="" className="h-14 max-w-40 shrink-0 object-contain" />}
      <div className="min-w-0 text-xs break-words text-zinc-600">
        <div className="font-semibold tracking-wide text-zinc-700 uppercase">{name}</div>
        {lines.filter(Boolean).map((l) => <div key={l}>{l}</div>)}
      </div>
    </div>
  );
}
