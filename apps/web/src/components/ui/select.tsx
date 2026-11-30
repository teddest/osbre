import { Check, ChevronDown } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "@/lib/utils";

const Select = SelectPrimitive.Root;

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn("text-osbre-body font-medium", className)}
      data-slot="select-label"
      {...props}
    />
  );
}

function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "flex min-h-11 min-w-0 w-full items-center justify-between gap-osbre-sm overflow-hidden rounded-control border border-input bg-background px-osbre-sm text-left text-osbre-body text-foreground outline-none transition-colors hover:bg-secondary/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[popup-open]:border-ring data-[popup-open]:ring-2 data-[popup-open]:ring-ring/50",
        className,
      )}
      data-slot="select-trigger"
      {...props}
    >
      {children}
    </SelectPrimitive.Trigger>
  );
}

function SelectValue({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return (
    <SelectPrimitive.Value
      className={cn("min-w-0 max-w-full flex-1 truncate", className)}
      data-slot="select-value"
      {...props}
    />
  );
}

function SelectIcon({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Icon>) {
  return (
    <SelectPrimitive.Icon
      className={cn("flex size-4 shrink-0 items-center justify-center text-muted-foreground", className)}
      data-slot="select-icon"
      {...props}
    >
      <ChevronDown aria-hidden="true" className="size-4" />
    </SelectPrimitive.Icon>
  );
}

function SelectContent({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Popup>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner alignItemWithTrigger={false} className="z-50 outline-none" sideOffset={4}>
        <SelectPrimitive.Popup
          className={cn(
            "min-w-[var(--anchor-width)] overflow-hidden rounded-control border border-border bg-popover text-popover-foreground shadow-sm",
            className,
          )}
          data-slot="select-content"
          {...props}
        >
          <SelectPrimitive.List className="max-h-[var(--available-height)] overflow-y-auto p-osbre-xxs">
            {children}
          </SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex min-h-10 w-full cursor-default items-center gap-osbre-sm rounded-control px-osbre-sm py-osbre-xs text-osbre-body outline-none select-none data-[highlighted]:bg-secondary data-[highlighted]:text-foreground data-[selected]:font-medium",
        className,
      )}
      data-slot="select-item"
      {...props}
    >
      <SelectPrimitive.ItemIndicator className="flex size-4 shrink-0 items-center justify-center">
        <Check aria-hidden="true" className="size-4" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText className="min-w-0 flex-1 truncate">{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectIcon, SelectItem, SelectLabel, SelectTrigger, SelectValue };
