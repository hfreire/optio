"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function CopyTitleButton({ title, className }: { title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(title);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the title");
    }
  };
  const label = copied ? "Copied" : "Copy title";
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      title={label}
      className={cn(
        "shrink-0 rounded p-1 text-text-muted/60 hover:bg-bg-hover hover:text-text",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}
