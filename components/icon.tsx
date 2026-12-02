import {
  ArrowRight, BadgeCheck, BarChart3, BedDouble, Bell, Ban, Brush, Building2, Bug, CalendarDays, Car, Check, CheckCircle2, ChefHat,
  CircleDollarSign, CircleHelp, ClipboardList, Clock, ConciergeBell, CreditCard, CupSoda, Download, FlaskConical, Globe, Hand, Hotel,
  Hourglass, House, Inbox, LayoutGrid, Lightbulb, List, Lock, Luggage, MessageSquare, Moon, Armchair, PartyPopper, Pause, Play,
  Power, Printer, RefreshCw, Settings, Shirt, SprayCan, Sparkles, SquarePen, Star, ThumbsUp, TrendingUp, TriangleAlert, Undo2,
  Upload, UserRound, Users, Utensils, Wallet, Wrench, X, Zap, Landmark, type LucideIcon,
} from "lucide-react";
import { Fragment } from "react";

// Um só estilo de ícone em todos os aparelhos. Os textos continuam usando o
// símbolo (é a chave da tradução); aqui ele vira desenho.
const ICONS: Record<string, LucideIcon> = {
  "▦": LayoutGrid, "🔔": Bell, "🛎": ConciergeBell, "📅": CalendarDays, "🚗": Car, "🧹": Brush, "🔧": Wrench, "🛠": Wrench,
  "💳": CreditCard, "🍽": Utensils, "👨‍🍳": ChefHat, "🧃": CupSoda, "📈": TrendingUp, "🌙": Moon, "📊": BarChart3, "❓": CircleHelp,
  "💬": MessageSquare, "⚙": Settings, "🏨": Hotel, "📋": ClipboardList, "💲": CircleDollarSign, "👥": Users, "🔒": Lock, "📥": Inbox,
  "🏢": Building2, "🌐": Globe, "🪑": Armchair, "💡": Lightbulb, "⬇": Download, "⚠": TriangleAlert, "🎉": PartyPopper, "⏳": Hourglass,
  "💵": Wallet, "⟳": RefreshCw, "✦": Sparkles, "★": Star, "➜": ArrowRight, "▶": Play, "✓": Check, "🚫": Ban, "🙋": Hand, "⏸": Pause,
  "⛔": Ban, "🖨": Printer, "☰": List, "⇪": Upload, "↩": Undo2, "↶": Undo2, "🧳": Luggage, "📝": SquarePen, "🛏": BedDouble,
  "✕": X, "🐞": Bug, "👍": ThumbsUp, "🧪": FlaskConical, "👋": Hand, "🧺": Shirt, "🧴": SprayCan, "⚡": Zap, "🏦": Landmark, "⏱": Clock,
  "⏻": Power, "●": UserRound, "🏠": House, "✅": CheckCircle2, "✔": BadgeCheck,
};

const SPLIT = new RegExp(`(${Object.keys(ICONS).sort((a, b) => b.length - a.length).join("|")})\\uFE0F?`, "u");

export function Icon({ e, className = "" }: { e: string; className?: string }) {
  const Svg = ICONS[e.replace(/️/g, "")];
  if (!Svg) return <>{e}</>;
  return <Svg aria-hidden strokeWidth={2.2} className={`inline-block size-[1.15em] shrink-0 align-[-0.18em] ${className}`} />;
}

// Texto com símbolos no meio: cada símbolo vira o ícone correspondente.
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(SPLIT).map((part, i) => (part === "" ? null : i % 2 ? <Icon key={i} e={part} /> : <Fragment key={i}>{part}</Fragment>))}
    </>
  );
}
