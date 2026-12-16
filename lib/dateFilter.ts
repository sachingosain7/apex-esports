/**
 * Shared IST (Asia/Kolkata) calendar utilities for systematic Month -> Date -> Lobby filtering.
 */

export function getIstDateKey(input: string | number | Date = Date.now()): string {
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return "";
  // en-CA yields YYYY-MM-DD reliably across Chromium/WebView/Node
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function getIstMonthKey(input: string | number | Date = Date.now()): string {
  const dateKey = getIstDateKey(input);
  return dateKey ? dateKey.slice(0, 7) : "";
}

export function getTodayIstDateKey(): string {
  return getIstDateKey(Date.now());
}

export function getTodayIstMonthKey(): string {
  return getIstMonthKey(Date.now());
}

export function getYesterdayIstDateKey(): string {
  return getIstDateKey(Date.now() - 24 * 60 * 60 * 1000);
}

export function formatMonthLabel(monthKey: string): string {
  if (!monthKey || monthKey.length < 7) return monthKey;
  const [y, m] = monthKey.split("-");
  const d = new Date(Date.UTC(Number(y), Number(m) - 1, 15));
  return d.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDateChipLabel(dateKey: string): string {
  if (!dateKey || dateKey.length < 10) return dateKey;
  const today = getTodayIstDateKey();
  const yesterday = getYesterdayIstDateKey();
  const [y, m, day] = dateKey.split("-");
  const d = new Date(Date.UTC(Number(y), Number(m) - 1, Number(day)));
  const shortDate = d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  if (dateKey === today) return `Today · ${shortDate}`;
  if (dateKey === yesterday) return `Yesterday · ${shortDate}`;
  return `${shortDate} ${y}`;
}
