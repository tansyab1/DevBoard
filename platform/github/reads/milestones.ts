import { z } from "zod";
import type { GithubGateway } from "../gateway";
import { count, id, itemNumber, page, time, title } from "./fields";
import { PAGE_SIZE, readFollowing, requestOptions, type Probed, type ProbeOptions } from "./pages";

const milestoneSchema = z
  .looseObject({
    id,
    number: itemNumber,
    title,
    due_on: time.nullable(),
    open_issues: count,
    closed_issues: count,
    html_url: page,
  })
  .transform((body) => ({
    id: body.id,
    number: body.number,
    title: body.title,
    dueOn: body.due_on,
    openIssues: body.open_issues,
    closedIssues: body.closed_issues,
    /** `null` if it is no address of GitHub. */
    url: body.html_url,
  }));
export type Milestone = Readonly<z.infer<typeof milestoneSchema>>;

const listSchema = z.array(milestoneSchema).transform((items) => ({ items }));

/**
 * All open milestones, by their due date.
 *
 * The validator of an answer is that of its first page. If that page is full, a change behind it could stay
 * unseen, so such a list has no validator and is read again each time.
 */
export async function readMilestones(
  gateway: GithubGateway,
  options: ProbeOptions,
): Promise<Probed<readonly Milestone[]>> {
  const request = {
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/milestones",
    parameters: { state: "open", per_page: PAGE_SIZE },
    schema: listSchema,
  } as const;
  const first = await gateway.rest({ ...request, validator: options.validator });
  if (!first.isChanged) return first;
  const { items } = await readFollowing(gateway, request, first);
  const isFull = first.data.items.length >= PAGE_SIZE;
  const validator = isFull ? { etag: null, lastModified: null } : first.validator;
  return { isChanged: true, data: items, validator };
}
