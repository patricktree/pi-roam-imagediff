// The image review's contract: a session's changed images in the git repository a conversation works in, and
// `ImageReview { session }`, the object the page reaches them through. Data only: every facet imports it.
//
// An image's two sides are its last commit (`old`, git's HEAD) and the working copy (`new`). Accepting one stages it
// (the index then holds the new side), reverting one restores the commit's, and a commit takes the accepted images
// alone.

import {
	arr,
	bool,
	bytes,
	FolderPath,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { imagediffPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** A file's path inside its repository, `/`-separated as git writes it, never stepping out of it. */
export const RepoPath = str({ min: 1, max: 4096 });

/** How a file changed against the last commit: in it and changed, new, or gone. */
export const ImageChange = oneOf("modified", "added", "deleted");

/** How a file changed against the last commit (see `ImageChange`). */
export type ImageChange = Static<typeof ImageChange>;

/**
 * One changed image: its path, how it changed, its path in the last commit where git saw a rename (`previous`), and
 * whether it is accepted (the index holds exactly what the working copy holds, and that differs from the commit).
 */
export const ChangedImage = obj({
	path: RepoPath,
	change: ImageChange,
	previous: opt(RepoPath),
	accepted: bool(),
});

/** One changed image (see `ChangedImage`). */
export type ChangedImage = Static<typeof ChangedImage>;

/** The most images a listing answers; past it `cut` says so. */
export const IMAGES_MAX = 2000;

/**
 * What a folder is for the review: in no git repository, or in one, with its root, its branch (`""`: a detached head)
 * and its changed images, sorted by path.
 */
export const ImagesRead = union([
	obj({ kind: lit("none") }),
	obj({
		kind: lit("repository"),
		root: FolderPath,
		branch: str({ max: 300 }),
		images: arr(ChangedImage, { max: IMAGES_MAX }),
		cut: bool(),
	}),
]);

/** What a folder is for the review (see `ImagesRead`). */
export type ImagesRead = Static<typeof ImagesRead>;

/** An image's side: the last commit's (`old`) or the working copy's (`new`). */
export const ImageSide = oneOf("old", "new");

/** An image's side (see `ImageSide`). */
export type ImageSide = Static<typeof ImageSide>;

/** The largest image a side answers, in bytes. */
export const IMAGE_BYTES_MAX = 32 * 1024 * 1024;

/** One side of an image: its bytes and the type its name says, or none where that side has no file. */
export const ImageBytes = union([obj({ bytes: bytes({ max: IMAGE_BYTES_MAX }), type: str({ max: 100 }) }), nul()]);

/** One side of an image (see `ImageBytes`). */
export type ImageBytes = Static<typeof ImageBytes>;

/** A commit's message, as a person writes it. */
export const CommitMessage = str({ min: 1, max: 10_000 });

/** What a commit made: its short id, or the words of the command that refused (a hook's among them). */
export const Committed = union([
	obj({ kind: lit("committed"), short: str({ max: 40 }) }),
	obj({ kind: lit("refused"), output: str({ max: 20_000 }) }),
]);

/** What a commit made (see `Committed`). */
export type Committed = Static<typeof Committed>;

/**
 * Session `session`'s image review, on the server, for a person or an agent present in it. Each call names where it
 * reads (`at`: the machine and folder of the conversation shown) and reads that machine anew; reading needs Read
 * there, changing the repository (accept, unstage, revert, commit) Use.
 */
export const ImageReview = imagediffPlugin.remote("review", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The repository holding `at`'s folder and its changed images now; `none` outside any. */
		images: method(obj({ at: LocationInput }), ImagesRead),
		/** One side of image `path` (`previous`: its path in the last commit, for the old side of a rename). */
		image: method(obj({ at: LocationInput, path: RepoPath, previous: opt(RepoPath), side: ImageSide }), ImageBytes),
		/** Stages each of `paths` as it is in the working copy. */
		accept: method(obj({ at: LocationInput, paths: arr(RepoPath, { min: 1, max: IMAGES_MAX }) })),
		/** Takes each of `paths` out of the index again, its working copy untouched. */
		unstage: method(obj({ at: LocationInput, paths: arr(RepoPath, { min: 1, max: IMAGES_MAX }) })),
		/** Restores each of `paths` as the last commit has it; a file new since then is removed. */
		revert: method(obj({ at: LocationInput, paths: arr(RepoPath, { min: 1, max: IMAGES_MAX }) })),
		/** Commits the accepted images `paths` alone, with `message`, the repository's hooks run. */
		commit: method(
			obj({ at: LocationInput, paths: arr(RepoPath, { min: 1, max: IMAGES_MAX }), message: CommitMessage }),
			Committed,
		),
	},
});

/** How long a commit may take, in seconds: a repository's hooks may lint and test. */
export const COMMIT_TIMEOUT_SECONDS = 15 * 60;
