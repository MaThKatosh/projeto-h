"use client";

import { Icon, Rich } from "@/components/icon";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useLiveRefresh } from "@/components/live-refresh";

import { useT } from "@/components/i18n";
export type NavItem = {
  label: string;
  icon: string;
  href?: string;
  soon?: string;
  group?: string;
  badge?: number;
};

export function Sidebar({
  items,
  userName,
  roleLabel,
  logout,
  hotelName,
}: {
  items: NavItem[];
  hotelName: string;
  userName: string;
  roleLabel: string;
  logout: () => Promise<void>;
}) {
  const tr = useT();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Contador de pedidos dos hóspedes no menu, sempre em dia.
  useLiveRefresh(items.some((i) => i.href === "/pedidos") ? ["requests.changed"] : []);
  const groups = [...new Set(items.flatMap((i) => (i.group ? [i.group] : [])))];
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  return (
    <aside className="bg-zinc-900 text-zinc-100 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:overflow-y-auto">
      {/* Topo (celular: com botão de menu) */}
      <div className="flex items-center justify-between px-4 py-3">
        <Link href="/mapa" className="flex items-center gap-2" onClick={() => setOpen(false)}>
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-lg font-black">{tr("H")}</span>
          <span className="truncate font-bold">{hotelName}</span>
        </Link>
        <button
          type="button"
          className="rounded-lg px-3 py-2 text-xl md:hidden"
          aria-label={open ? tr("Fechar menu") : tr("Abrir menu")}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon e={open ? "✕" : "☰"} />
        </button>
      </div>

      <div className={`${open ? "block" : "hidden"} px-3 pb-4 md:block`}>
        <nav className="space-y-0.5">
          {items.filter((i) => !i.group).map((item) => (
            <NavLink key={item.label} item={item} active={isActive(item.href, pathname)} onNavigate={() => setOpen(false)} />
          ))}
        </nav>
        {groups.map((group) => {
          const list = items.filter((i) => i.group === group);
          const shown = openGroups[group] ?? (group !== "Administração" || list.some((i) => isActive(i.href, pathname)));
          const alerts = list.reduce((t, i) => t + (i.badge ?? 0), 0);
          return (
            <div key={group} className="mt-2">
              <button
                type="button"
                aria-expanded={shown}
                onClick={() => setOpenGroups((g) => ({ ...g, [group]: !shown }))}
                className="flex min-h-8 w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold tracking-wide text-zinc-400 uppercase hover:text-white max-md:min-h-10"
              >
                <span className="flex-1">{tr(group)}</span>
                {!shown && alerts > 0 && <span className="rounded-full bg-red-600 px-2 font-bold text-white">{alerts}</span>}
                <span aria-hidden className={`transition ${shown ? "rotate-90" : ""}`}>›</span>
              </button>
              {shown && (
                <nav className="space-y-0.5">
                  {list.map((item) => (
                    <NavLink key={item.label} item={item} active={isActive(item.href, pathname)} onNavigate={() => setOpen(false)} />
                  ))}
                </nav>
              )}
            </div>
          );
        })}

        <div className="mt-3 border-t border-zinc-800 pt-3">
          <Link
            href="/perfil"
            onClick={() => setOpen(false)}
            className={`block rounded-lg px-3 py-2 hover:bg-zinc-800 ${pathname === "/perfil" ? "bg-zinc-800" : ""}`}
          >
            <span className="block truncate text-sm font-semibold">{userName}</span>
            <span className="block text-xs text-zinc-400">{roleLabel}{" "}{tr("· meu perfil")}</span>
          </Link>
          <form action={logout}>
            <button type="submit" className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-400 hover:bg-zinc-800 hover:text-white"><Rich text={tr("⏻ Sair")} /></button>
          </form>
        </div>
      </div>
    </aside>
  );
}

function isActive(href: string | undefined, pathname: string) {
  return !!href && (pathname === href || pathname.startsWith(href + "/"));
}

function NavLink({ item, active, onNavigate }: { item: NavItem; active: boolean; onNavigate: () => void }) {
  const tr = useT();
  if (!item.href) {
    return (
      <div className="flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-sm text-zinc-500" title={tr("Chega na {0}", [item.soon])}>
        <span className="w-5 text-center opacity-60"><Icon e={item.icon} /></span>
        <span className="flex-1">{tr(item.label)}</span>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">{item.soon}</span>
      </div>
    );
  }
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={`flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-medium max-md:min-h-11 ${
        active ? "bg-blue-600 text-white" : "text-zinc-200 hover:bg-zinc-800"
      }`}
    >
      <span className="w-5 text-center"><Icon e={item.icon} /></span>
      <span className="flex-1">{tr(item.label)}</span>
      {item.badge ? <span className="rounded-full bg-red-600 px-2 text-xs font-bold text-white">{item.badge}</span> : null}
    </Link>
  );
}
