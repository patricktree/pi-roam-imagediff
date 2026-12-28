// `ImageReview { session }` on the server: a session's image review for a person or an agent present in it. Each call
// reads what the caller reaches on the machine at the session now (`placeReachNow`: Use or Read for a person, Work for
// an agent), reaches the machine anew, places the folder and asks git for the repository holding it. A person with
// Read alone reads only a repository inside the session's folders and changes nothing; changing the repository
// (accept, unstage, revert, commit) needs Use (an agent: Work).

import {
	type Admission,
	type AdmitSelf,
	allow,
	appendedPath,
	type Caller,
	type Context,
	type Ctx,
	deny,
	type FacetHost,
	type FolderPath,
	forbidden,
	invalid,
	isFullPath,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { inFolders, outsideFolders, placeReachNow, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { COMMIT_TIMEOUT_SECONDS, IMAGES_MAX, ImageReview, type ImagesRead } from "./contract.ts";
import { Git } from "./git.ts";
import { messages } from "./messages.ts";
import { imagesOfStatus, imageType } from "./status.ts";

/** A repository as a call found it: the machine's host, its root, and whether the caller may change it. */
type Found = { readonly host: MachineHost; readonly root: FolderPath; readonly git: Git; readonly writes: boolean };

/** The most a status listing reads, in characters. */
const STATUS_MAX = 4 * 1024 * 1024;

/** Serves `ImageReview` on `host`: for a person or an agent present in the session. */
export function serveImageReview(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ImageReview,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			/** The repository holding `at`'s folder, the machine rule checked first; none outside any. */
			const find = async (at: LocationInput, ctx: Ctx): Promise<Found | undefined> =>
				foundAt(things, keep.value, session, at, caller, ctx);
			/** As `find`, refused outside any repository. */
			const must = async (at: LocationInput, ctx: Ctx): Promise<Found> => {
				const found = await find(at, ctx);
				if (found === undefined) throw noRepository(at.folder);
				return found;
			};
			/** As `must`, refused for a caller who may not change the repository. */
			const writing = async (at: LocationInput, ctx: Ctx): Promise<Found> => {
				const found = await must(at, ctx);
				if (!found.writes)
					throw forbidden("image review: Read alone changes nothing", { message: messages.message("readOnly") });
				return found;
			};
			return {
				images: async ({ at }, ctx): Promise<ImagesRead> => {
					const found = await find(at, ctx);
					if (found === undefined) return NONE;
					const [status, branch] = await Promise.all([
						found.git.must(
							["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
							STATUS_MAX,
							ctx,
						),
						found.git.run(["symbolic-ref", "--quiet", "--short", "HEAD"], 1024, ctx),
					]);
					const images = imagesOfStatus(status.stdout);
					return {
						kind: "repository",
						root: found.root,
						branch: branch.exitCode === 0 ? branch.stdout.trim() : "",
						images: images.slice(0, IMAGES_MAX),
						cut: status.cut || images.length > IMAGES_MAX,
					};
				},
				image: async ({ at, path, previous, side }, ctx) => {
					const found = await must(at, ctx);
					const type = imageType(path);
					if (type === undefined) throw notAnImage(path);
					if (side === "old") {
						const bytes = await found.git.blob(`HEAD:${checkedPath(previous ?? path)}`, ctx);
						return bytes === undefined ? null : { bytes, type };
					}
					const file = fileOf(found, path);
					const there = await found.host.env.exists(file, ctx);
					if (!there.ok || !there.value) return null;
					const bytes = await found.host.env.readBinaryFile(file, ctx);
					if (!bytes.ok) throw invalid("args", `image review: ${path}: ${bytes.error.message}`);
					return { bytes: bytes.value, type };
				},
				accept: async ({ at, paths }, ctx) => {
					const found = await writing(at, ctx);
					await found.git.must(["add", "--all", "--", ...paths.map(checkedPath)], 64 * 1024, ctx);
					return null;
				},
				unstage: async ({ at, paths }, ctx) => {
					const found = await writing(at, ctx);
					const checked = paths.map(checkedPath);
					const head = await found.git.run(["rev-parse", "--verify", "--quiet", "HEAD"], 1024, ctx);
					// Before the first commit there is no HEAD to restore the index from.
					await found.git.must(
						head.exitCode === 0
							? ["restore", "--staged", "--", ...checked]
							: ["rm", "--cached", "--quiet", "--", ...checked],
						64 * 1024,
						ctx,
					);
					return null;
				},
				revert: async ({ at, paths }, ctx) => {
					const found = await writing(at, ctx);
					for (const path of paths.map(checkedPath)) {
						const inHead = await found.git.run(["cat-file", "-e", `HEAD:${path}`], 1024, ctx);
						if (inHead.exitCode === 0) {
							await found.git.must(
								["restore", "--source=HEAD", "--staged", "--worktree", "--", path],
								64 * 1024,
								ctx,
							);
							continue;
						}
						// New since the last commit: out of the index, then off the disk.
						await found.git.run(["rm", "--cached", "--quiet", "--ignore-unmatch", "--", path], 64 * 1024, ctx);
						const removed = await found.host.env.remove(fileOf(found, path), { force: true }, ctx);
						if (!removed.ok) throw invalid("args", `image review: ${path}: ${removed.error.message}`);
					}
					return null;
				},
				commit: async ({ at, paths, message }, ctx) => {
					const found = await writing(at, ctx);
					const done = await found.git.commit(paths.map(checkedPath), message, COMMIT_TIMEOUT_SECONDS, ctx);
					if (!done.ok) return { kind: "refused", output: done.output.slice(-20_000) };
					const short = await found.git.run(["rev-parse", "--short", "HEAD"], 1024, ctx);
					return { kind: "committed", short: short.stdout.trim().slice(0, 40) };
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** No repository: one value. */
const NONE = { kind: "none" } as const;

/**
 * The repository holding `at`'s folder for `caller` in `session`: what the caller reaches there read now before the
 * machine is reached for anything else, the folder placed in the machine's spelling (for Read inside the session's
 * folders), then git asked for its root (for Read, a root outside them is refused).
 */
async function foundAt(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	at: LocationInput,
	caller: Caller,
	ctx: Ctx,
): Promise<Found | undefined> {
	const machine: MachineId = at.machine;
	const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	const on = await reached(things, keep, session, machine, ctx);
	const folder = reach.kind === "read" ? await reachablePath(on, reach, session, at.folder, ctx) : at.folder;
	const placed = await placedFolder(on.env, folder, ctx);
	if (!placed.ok) throw noRepository(at.folder);
	const top = await new Git(on.env, placed.value).run(["rev-parse", "--show-toplevel"], 64 * 1024, ctx);
	if (top.exitCode !== 0) return undefined;
	const rootText = top.stdout.trim();
	const root = await placedFolder(on.env, rootText, ctx);
	if (!root.ok) return undefined;
	if (reach.kind === "read" && !inFolders(reach.folders, root.value)) throw outsideFolders(root.value);
	return { host: on, root: root.value, git: new Git(on.env, root.value), writes: reach.kind !== "read" };
}

/** Machine `machine`'s host as the server reaches it in `session` now; refused when it can't. */
async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	machine: MachineId,
	context: Context,
): Promise<MachineHost> {
	let host: MachineHost | undefined;
	try {
		host = await reachMachine(things, keep, session, machine, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		throw invalid("args", `image review: machine ${machine} can't be reached: ${String(error)}`, {
			message: messages.message("unreachable"),
		});
	}
	if (host === undefined)
		throw invalid("args", `image review: no machine ${machine}`, { message: messages.message("unreachable") });
	return host;
}

/** `path` as a repository's own path: no step out of its root, never a full path; refused otherwise. */
function checkedPath(path: string): string {
	// machine-paths: a repository's own `/`-separated path (git's form on every system), never a machine's.
	if (path.split("/").some((part) => part === ".." || part === "" || part === ".") || isFullPath(path))
		throw invalid("args", `image review: ${path} is no path in the repository`);
	return path;
}

/** The full path of repository path `path` in `found`. */
function fileOf(found: Found, path: string): string {
	const file = appendedPath(found.root, checkedPath(path));
	if (file === undefined) throw invalid("args", `image review: ${path} is no path in the repository`);
	return file;
}

/** The refusal of a folder in no repository. */
function noRepository(folder: string) {
	return invalid("args", `image review: ${folder} is in no repository`, {
		message: messages.message("noRepository", folder),
	});
}

/** The refusal of a file that isn't an image the review shows. */
function notAnImage(path: string) {
	return invalid("args", `image review: ${path} is not an image`);
}

/** The denial of a caller not present in the session. */
const NOT_HERE: Admission<never> = deny("image review: not present in this session", messages.message("notPresent"));

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/** The admission of a person or an agent present in session `session` (a row of its own in the answers, live). */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
