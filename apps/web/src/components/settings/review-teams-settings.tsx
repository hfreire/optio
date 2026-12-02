"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { SectionCard } from "@/components/ui/section-card";
import { Button } from "@/components/ui/button";

type TeamsState = Awaited<ReturnType<typeof api.getPrInboxTeams>>;

/** Settings → Notifications → Team review requests: opt in, per GitHub team. */
export function ReviewTeamsSettings() {
  const [state, setState] = useState<TeamsState | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .getPrInboxTeams()
      .then((res) => {
        setState(res);
        setTicked(res.selected);
      })
      .catch(() => {});
  }, []);

  if (!state) return null;

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.setPrInboxTeams({ teams: ticked });
      setTicked(res.selected);
      toast.success("Saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  };

  const toggle = (slug: string) =>
    setTicked((prev) => (prev.includes(slug) ? prev.filter((t) => t !== slug) : [...prev, slug]));

  return (
    <SectionCard
      label="Team review requests"
      hint="Treat a review requested from a team as asking you"
      summary={ticked.length ? `${ticked.length} selected` : "None"}
      bodyClassName="p-4 space-y-3"
    >
      {state.unavailable ? (
        <p className="text-sm text-text-muted">{state.unavailable.message}</p>
      ) : state.teams.length === 0 ? (
        <p className="text-sm text-text-muted">You aren't in any GitHub teams.</p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {state.teams.map((team) => (
              <li key={team.slug}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={ticked.includes(team.slug)}
                    onChange={() => toggle(team.slug)}
                    className="accent-[#6d28d9]"
                  />
                  <span>{team.name}</span>
                  <span className="font-mono text-xs text-text-muted">{team.slug}</span>
                </label>
              </li>
            ))}
          </ul>
          <Button size="sm" onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="animate-spin" />}
            Save
          </Button>
        </>
      )}
    </SectionCard>
  );
}
