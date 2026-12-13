"use client";

import { useId, useMemo, useRef } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, X } from "lucide-react";
import type { TimezoneOption } from "@/lib/business-hours";
import { cn } from "@/lib/utils";
import { fieldClass } from "./AdminCatalogueEditors";

const controlClass = "inline-flex min-h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary";

export function TimezoneCombobox({ timezone, timezones, disabled, error, onZone }: {
  timezone: string | null;
  timezones: TimezoneOption[];
  disabled: boolean;
  error?: string;
  onZone: (value: string | null) => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => timezone
    ? timezones.find(option => option.id === timezone) ?? { id: timezone, label: timezone }
    : null, [timezone, timezones]);

  return <Combobox.Root items={timezones} value={selected} disabled={disabled}
    itemToStringLabel={(option: TimezoneOption) => option.label}
    itemToStringValue={(option: TimezoneOption) => option.id}
    onValueChange={(option, details) => {
      // Erasing the search text must not clear the saved draft selection.
      if (details.reason === "input-clear") {
        details.cancel();
        return;
      }
      onZone(option?.id ?? null);
    }}
    filter={(option, query) => {
      const search = query.toLowerCase();
      return query === selected?.label || option.label.toLowerCase().includes(search) || option.id.toLowerCase().includes(search);
    }}
  >
    <label htmlFor={inputId} className="mb-1 block text-sm">Timezone</label>
    <div ref={anchor} className="flex min-w-0 items-center gap-1">
      <Combobox.Input id={inputId} aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined} placeholder="Search timezones"
        onKeyDown={event => {
          if (event.key === "Enter" && !event.currentTarget.getAttribute("aria-activedescendant")) event.preventDefault();
        }}
        autoCapitalize="none" spellCheck={false} className={cn(fieldClass, "text-base sm:text-sm")} />
      <Combobox.Clear type="button" tabIndex={0} aria-label="Clear timezone" className={controlClass}>
        <X aria-hidden="true" className="size-4" />
      </Combobox.Clear>
      <Combobox.Trigger type="button" role="button" tabIndex={-1} aria-haspopup="listbox" aria-label="Show timezones" className={controlClass}>
        <ChevronDown aria-hidden="true" className="size-4" />
      </Combobox.Trigger>
    </div>
    {error && <p id={errorId} className="mt-2 text-sm text-destructive">{error}</p>}
    <Combobox.Portal>
      <Combobox.Positioner anchor={anchor} positionMethod="fixed" side="bottom" align="start" sideOffset={4}
        collisionPadding={8} collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
        className="z-[60] [width:min(var(--anchor-width),var(--available-width))] data-[anchor-hidden]:invisible">
        <Combobox.Popup className="flex max-h-[min(18rem,var(--available-height))] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl">
          <Combobox.Empty className="text-sm text-muted-foreground not-empty:p-3">No timezones match that search.</Combobox.Empty>
          <Combobox.List className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain">
            {(option: TimezoneOption) => (
              <Combobox.Item key={option.id} value={option}
                className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[selected]:font-semibold">
                <span className="min-w-0 flex-1 wrap-anywhere">{option.label}</span>
                <Combobox.ItemIndicator><Check aria-hidden="true" className="size-4 shrink-0" /></Combobox.ItemIndicator>
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  </Combobox.Root>;
}
