import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { value: "open", label: "Open", href: "/reviews" },
  { value: "history", label: "Review history", href: "/reviews/history" },
] as const;

export function PullRequestTabs({ active }: { active: (typeof TABS)[number]["value"] }) {
  return (
    <nav aria-label="Pull requests" className="mb-4 flex gap-5 border-b border-border/60 text-sm">
      {TABS.map((tab) => (
        <Link
          key={tab.value}
          href={tab.href}
          aria-current={tab.value === active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 pb-2",
            tab.value === active
              ? "border-primary font-medium text-text-heading"
              : "border-transparent text-text-muted hover:text-text",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
