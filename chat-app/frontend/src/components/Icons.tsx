import type { ReactNode } from "react";
import type { Member } from "../chatTypes";

const icons = {
  logo: <><path d="M3 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2z"/><path d="M7 8h6M7 11h4"/><path d="M20 7a2 2 0 0 1 1 2v7a2 2 0 0 1-2 2h-1v3l-4-3h-3"/></>,
  search: <><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></>,
  hash: <path d="m10 3-4 18m12-18-4 18M4 9h16M3 15h16"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  chevron: <path d="m9 18 6-6-6-6"/>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4"/><circle cx="9" cy="7" r="4"/><path d="M16 3a4 4 0 0 1 0 8"/></>,
  bookmark: <path d="M6 4h12v16l-6-4-6 4z"/>,
  reply: <path d="m9 6-6 6 6 6M3 12h11a6 6 0 0 1 6 6"/>,
  send: <><path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/></>,
  link: <><path d="m9 15 6-6M10 18l-3 3a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2-5 3-3a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0) scale(.92)"/></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  logout: <><path d="M10 17v3H4V4h6v3m3 1 4 4-4 4m4-4H8"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  message: <path d="M4 4h16v12H9l-5 4z"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  smile: <><circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M9 9h.01M15 9h.01"/></>,
  phone: <path d="M5.4 3.8 7.6 3l3 4.9-2.4 1.9a13 13 0 0 0 6 6l1.9-2.4 4.9 3-.8 2.2a2.6 2.6 0 0 1-2.8 1.7A17.7 17.7 0 0 1 3.7 6.6a2.6 2.6 0 0 1 1.7-2.8Z"/>,
} satisfies Record<string, ReactNode>;

export function Icon({ name, size = 18 }: { name: keyof typeof icons; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>;
}

const swatches = ["lilac", "sage", "peach", "blue", "rose"];

export function Avatar({ person, size = "" }: { person: Member; size?: string }) {
  const initials = person.username.trim().split(/\s+/).slice(0, 2).map((name) => Array.from(name)[0]).join("").toUpperCase();
  const index = Array.from(person.id).reduce((total, character) => total + character.charCodeAt(0), 0) % swatches.length;
  return <span aria-hidden="true" className={`avatar ${swatches[index]} ${size}`}>{initials}</span>;
}
