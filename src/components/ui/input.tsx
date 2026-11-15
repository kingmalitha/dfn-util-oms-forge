import * as React from "react"
import { cn } from "cn"

type InputProps = Omit<React.ComponentProps<"input">, "size"> & {
  /** `underline` (default) for form fields; `box` for inputs in toolbars and table rows. */
  variant?: "underline" | "box"
}

function Input({ className, type, variant = "underline", ...props }: InputProps) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "w-full min-w-0 border border-transparent bg-transparent text-base transition-[color,border-color] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        variant === "box"
          ? "bg-input/20 h-8 border-border px-2 text-xs focus-visible:border-ring aria-invalid:border-destructive md:text-xs"
          : "h-10 border-b-input px-0 py-1 focus-visible:border-b-ring aria-invalid:border-b-destructive dark:aria-invalid:border-b-destructive/50",
        className
      )}
      {...props}
    />
  )
}

export { Input }
