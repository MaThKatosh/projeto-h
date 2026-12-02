import Link from "next/link";
import { getT } from "@/lib/i18n/server";

export default async function NotFound() {
  const tr = await getT();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="text-5xl font-black text-zinc-300">404</div>
      <h1 className="text-xl font-bold">{tr("Página não encontrada")}</h1>
      <p className="text-sm text-zinc-600">{tr("O endereço pode estar errado ou o item não existe mais.")}</p>
      <Link href="/mapa" className="btn-primary">{tr("Ir para o mapa de quartos")}</Link>
    </div>
  );
}
