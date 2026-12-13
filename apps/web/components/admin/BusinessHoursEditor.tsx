"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { displayTime, weekdayLabel, weekdays, type TimezoneOption, type Weekday, type WeeklySchedule } from "@/lib/business-hours";
import { TimezoneCombobox } from "./TimezoneCombobox";
import { fieldClass } from "./AdminCatalogueEditors";

export function BusinessHoursEditor({ timezone, timezones, schedule, legacy, errors, disabled, onZone, onSchedule }: {
  timezone: string | null;
  timezones: TimezoneOption[];
  schedule: WeeklySchedule | null;
  legacy: string | null;
  errors: Record<string, string>;
  disabled: boolean;
  onZone: (value: string | null) => void;
  onSchedule: (value: WeeklySchedule | null) => void;
}) {
  const [notice, setNotice] = useState("");
  const suggestion = timezones.find(option => option.id === "Asia/Kolkata");

  function copy(day: Weekday) {
    const hours = schedule?.[day];
    if (!schedule || !hours) return;
    const copy = { ...schedule };
    for (const target of weekdays) if (copy[target]) copy[target] = hours;
    onSchedule(copy);
    setNotice(`Copied ${weekdayLabel(day)} timings to the other open days.`);
  }

  return <fieldset disabled={disabled} className="my-5 min-w-0 space-y-4 border-t border-white/10">
    <legend className="pr-3 font-semibold">Timezone and operating hours</legend>
    <TimezoneCombobox timezone={timezone} timezones={timezones} disabled={disabled} error={errors.timezone} onZone={onZone} />
    {!timezone && suggestion && <Button type="button" variant="outline" onClick={() => onZone(suggestion.id)}>
      Use {suggestion.label}
    </Button>}
    {legacy && <div className="min-w-0 text-sm">
      <p className="font-medium">Previously published hours</p>
      <p className="whitespace-pre-line wrap-anywhere text-muted-foreground">{legacy}</p>
      <p className="mt-1 text-muted-foreground">These hours are kept and displayed whenever there is no weekly schedule.</p>
    </div>}
    {schedule ? <>
      <p className="text-sm text-muted-foreground">Set one time range per open day. Copying timings only changes other days marked open.</p>
      {weekdays.map(day => {
        const hours = schedule[day];
        const label = weekdayLabel(day);
        const dayError = errors[`weeklySchedule.${day}`] || errors[`weeklySchedule.${day}.opensAt`] || errors[`weeklySchedule.${day}.closesAt`];
        return <fieldset key={day} className="min-w-0 rounded-lg border border-border p-3">
          <legend className="px-1 font-medium">{label}</legend>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={hours !== null} onChange={event => {
              setNotice("");
              onSchedule({ ...schedule, [day]: event.target.checked ? { opensAt: "", closesAt: "" } : null });
            }} />
            {label} open
          </label>
          {hours && <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {(["opensAt", "closesAt"] as const).map(key => (
              <label key={key} className="min-w-0 text-sm">
                {label} {key === "opensAt" ? "opens" : "closes"}
                <input type="time" value={hours[key]} required className={fieldClass}
                  onChange={event => { setNotice(""); onSchedule({ ...schedule, [day]: { ...hours, [key]: event.target.value } }); }} />
                <span className="block text-muted-foreground">{displayTime(hours[key])}</span>
              </label>
            ))}
            {dayError && <p className="text-sm text-destructive sm:col-span-2">{dayError}</p>}
            <Button type="button" variant="outline" className="justify-self-start sm:col-span-2"
              disabled={!hours.opensAt || hours.closesAt <= hours.opensAt || weekdays.every(target => target === day || !schedule[target])}
              onClick={() => copy(day)}>Copy {label} timings</Button>
          </div>}
        </fieldset>;
      })}
      <Button type="button" variant="outline" onClick={() => { onSchedule(null); setNotice("Weekly schedule cleared from the draft."); }}>
        Clear weekly schedule
      </Button>
    </> : <Button type="button" variant="outline" onClick={() => {
      setNotice("");
      onSchedule({ monday: null, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: null, sunday: null });
    }}>Add weekly schedule</Button>}
    {errors.weeklySchedule && <p className="text-sm text-destructive">{errors.weeklySchedule}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </fieldset>;
}
