import { eq } from "drizzle-orm";
import type { PullRequest } from "@optio/shared";
import { db } from "../db/client.js";
import { tasks, type repos } from "../db/schema.js";

type Filters = NonNullable<(typeof repos.$inferSelect)["externalReviewFilters"]>;

/** Whether the PR is the product of an Optio coding task. */
async function isOptioAuthoredPr(prUrl: string): Promise<boolean> {
  const [row] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.prUrl, prUrl))
    .limit(1);
  return !!row;
}

/** Whether the repo's filters let Optio review this PR without being asked. */
export async function passesReviewFilters(
  pr: Pick<PullRequest, "url" | "draft" | "author" | "labels">,
  filters: Filters | null,
): Promise<boolean> {
  if (!filters) return true;
  if (filters.skipDrafts && pr.draft) return false;

  const author = pr.author ?? "";
  if (filters.includeAuthors && filters.includeAuthors.length > 0) {
    if (!author || !filters.includeAuthors.includes(author)) return false;
  }
  if (filters.excludeAuthors && filters.excludeAuthors.includes(author)) return false;

  const labels = pr.labels ?? [];
  if (filters.includeLabels && filters.includeLabels.length > 0) {
    if (!labels.some((l) => filters.includeLabels!.includes(l))) return false;
  }
  if (filters.excludeLabels && labels.some((l) => filters.excludeLabels!.includes(l))) return false;

  return !(filters.skipOptioAuthored && (await isOptioAuthoredPr(pr.url)));
}
