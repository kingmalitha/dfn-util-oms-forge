import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface Props {
  title: ReactNode;
  /** Right-aligned actions (pushed to the end of the row). */
  actions?: ReactNode;
  /** Extra header content placed right after the title. */
  children?: ReactNode;
  as?: "h1" | "h2" | "h3";
  className?: string;
  titleClassName?: string;
}

/** Header row of a card or page: uppercase title on the left, optional actions on the right. */
export function PanelHeader({ title, actions, children, as: Title = "h2", className, titleClassName }: Props) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-5 py-3", className)}>
      <Title className={cn("panel-title", titleClassName)}>{title}</Title>
      {children}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
