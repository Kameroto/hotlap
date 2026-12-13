export const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Weekday = typeof weekdays[number];
export type DailyHours = { opensAt: string; closesAt: string };
export type WeeklySchedule = Record<Weekday, DailyHours | null>;

export function weekdayLabel(day: Weekday) {
  return day[0].toUpperCase() + day.slice(1);
}

export function displayTime(time: string) {
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) return "";
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? "AM" : "PM"}`;
}

export function zoneCity(zone: string) {
  const parts = zone.replaceAll("_", " ").split("/");
  const city = parts.pop();
  return parts.length ? `${city}, ${parts.join(" / ")}` : zone;
}

export type TimezoneOption = { id: string; label: string };

export function displaySchedule(schedule: WeeklySchedule) {
  const groups: { first: Weekday; last: Weekday; label: string }[] = [];
  for (const day of weekdays) {
    const hours = schedule[day];
    const opens = hours && displayTime(hours.opensAt);
    const closes = hours && displayTime(hours.closesAt);
    const label = hours ? (opens && closes ? `${opens}–${closes}` : "Hours incomplete") : "Closed";
    const previous = groups.at(-1);
    if (previous?.label === label) previous.last = day;
    else groups.push({ first: day, last: day, label });
  }
  return groups.map(({ first, last, label }) => {
    const days = first === last ? weekdayLabel(first) : `${weekdayLabel(first)}–${weekdayLabel(last)}`;
    return `${days} · ${label}`;
  }).join("\n");
}
