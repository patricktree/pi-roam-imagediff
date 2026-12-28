// `git status --porcelain=v1 -z` read into the review's changed images: each file whose name says it is an image, how
// it changed against the last commit, and whether it is accepted (staged as it is in the working copy). Shared by the
// server and its tests.

import type { ChangedImage, ImageChange } from "./contract.ts";

/** The extensions the review shows, each with the type a page draws it by. */
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
};

/** The type `path`'s extension says, or none for a file that isn't an image the review shows. */
export function imageType(path: string): string | undefined {
	const dot = path.lastIndexOf(".");
	if (dot < 0 || dot < path.lastIndexOf("/")) return undefined;
	return IMAGE_TYPES[path.slice(dot + 1).toLowerCase()];
}

/**
 * The changed images of `git status --porcelain=v1 -z --untracked-files=all` output `text`, sorted by path. An entry is
 * `XY <path>` (X the index against HEAD, Y the working copy against the index); a rename or copy has its old path as
 * the next entry. Unmerged entries are left out: the review is no merge tool.
 */
export function imagesOfStatus(text: string): ChangedImage[] {
	const entries = text.split("\0");
	const images: ChangedImage[] = [];
	for (let at = 0; at < entries.length; at++) {
		const entry = entries[at]!;
		if (entry.length < 4) continue;
		const index = entry[0]!;
		const work = entry[1]!;
		const path = entry.slice(3);
		const renamed = index === "R" || index === "C";
		const previous = renamed ? entries[++at] : undefined;
		if (imageType(path) === undefined) continue;
		const change = changeOf(index, work);
		if (change === undefined) continue;
		const accepted = index !== " " && index !== "?" && work === " ";
		const image: ChangedImage =
			previous === undefined || index === "C" ? { path, change, accepted } : { path, change, previous, accepted };
		images.push(image);
	}
	return images.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** How a file with status `XY` changed against the last commit; none for an unmerged one. */
function changeOf(index: string, work: string): ImageChange | undefined {
	if (index === "U" || work === "U" || (index === "A" && work === "A") || (index === "D" && work === "D")) return;
	if (index === "?" || index === "A" || index === "C") return work === "D" ? undefined : "added";
	if (index === "D" || work === "D") return "deleted";
	return "modified";
}

/** The name a person knows an image's test by: `snapshots/arwag.spec.js/arwag-spec-1.png` → `arwag`. */
export function subjectOf(path: string): string {
	const parts = path.split("/");
	const folder = parts.at(-2);
	const file = parts.at(-1) ?? path;
	const spec = folder === undefined ? undefined : /^(.+?)\.(?:spec|test)\.[cm]?[jt]sx?(?:-snapshots)?$/.exec(folder);
	if (spec?.[1] !== undefined) return spec[1];
	const playwright = folder === undefined ? undefined : /^(.+?)-snapshots$/.exec(folder);
	if (playwright?.[1] !== undefined) return playwright[1].replace(/\.(?:spec|test)\.[cm]?[jt]sx?$/, "");
	const dot = file.lastIndexOf(".");
	return dot > 0 ? file.slice(0, dot) : file;
}
