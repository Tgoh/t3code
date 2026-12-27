import type { ProjectId } from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";

interface TitledThread {
  readonly title: string;
  readonly projectId: ProjectId;
}
type ProjectTitles = ReadonlyMap<ProjectId, string>;

const MAX_ELSEWHERE = 10;

const foldName = (name: string) =>
  foldSearchText(name)
    .trim()
    .replace(/\s*\/\s*/g, "/");

/**
 * The threads a "Project/Thread" name picks out, in the order given: those with exactly that
 * title, or, when none has it, those whose title contains it.
 */
export function threadsNamedWithProject<T extends TitledThread>(
  name: string,
  threads: ReadonlyArray<T>,
  projectTitles: ProjectTitles,
): ReadonlyArray<T> {
  const folded = foldName(name);
  // Titles can hold slashes too, so the project's own title decides where the split falls.
  const wantedTitles = new Map<ProjectId, string>();
  for (const [projectId, projectTitle] of projectTitles) {
    const prefix = `${foldName(projectTitle)}/`;
    if (folded.length > prefix.length && folded.startsWith(prefix)) {
      wantedTitles.set(projectId, folded.slice(prefix.length));
    }
  }
  if (wantedTitles.size === 0) return [];
  const partial = threads.filter((thread) => {
    const wanted = wantedTitles.get(thread.projectId);
    return wanted !== undefined && foldName(thread.title).includes(wanted);
  });
  const exact = partial.filter(
    (thread) => foldName(thread.title) === wantedTitles.get(thread.projectId),
  );
  return exact.length > 0 ? exact : partial;
}

/** "Project/Thread" names of the threads titled exactly `title`. */
export function namesOfThreadsTitled(
  title: string,
  threads: ReadonlyArray<TitledThread>,
  projectTitles: ProjectTitles,
): ReadonlyArray<string> {
  const folded = foldName(title);
  const names = threads.flatMap((thread) => {
    const projectTitle = projectTitles.get(thread.projectId);
    return projectTitle !== undefined && foldName(thread.title) === folded
      ? [`${projectTitle}/${thread.title}`]
      : [];
  });
  return [...new Set(names)].slice(0, MAX_ELSEWHERE);
}
