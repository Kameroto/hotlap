import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type QuantityStepperProps = {
  label: string;
  itemName: string;
  quantity: number;
  canDecrease: boolean;
  canIncrease: boolean;
  busy?: boolean;
  disabled?: boolean;
  className?: string;
  onChange: (direction: -1 | 1) => void;
};

export default function QuantityStepper({
  label, itemName, quantity, canDecrease, canIncrease, busy, disabled, className, onChange,
}: QuantityStepperProps) {
  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={busy}
      className={cn(
        "grid h-10 grid-cols-[minmax(0,2.5rem)_minmax(3ch,1fr)_minmax(0,2.5rem)] gap-1 rounded-lg border border-primary/45 bg-primary/10",
        className,
      )}
    >
      <Button type="button" size="icon" className="-m-px w-full min-w-0"
        aria-label={`Decrease ${itemName} quantity`}
        disabled={disabled || !canDecrease}
        aria-disabled={busy || disabled || !canDecrease}
        onClick={() => { if (!busy) onChange(-1); }}>
        <Minus aria-hidden="true" />
      </Button>
      <output aria-label={`${itemName} quantity ${quantity}`}
        className="self-center text-center text-sm font-bold text-primary tabular-nums">
        {quantity}
      </output>
      <Button type="button" size="icon" className="-m-px w-full min-w-0"
        aria-label={`Increase ${itemName} quantity`}
        disabled={disabled || !canIncrease}
        aria-disabled={busy || disabled || !canIncrease}
        onClick={() => { if (!busy) onChange(1); }}>
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}
