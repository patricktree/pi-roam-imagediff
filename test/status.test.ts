// `git status --porcelain=v1 -z` read into changed images: images only, how each changed, which are accepted, and the
// name a person knows an image's test by.
import assert from "node:assert/strict";
import { it } from "node:test";
import { imagesOfStatus, subjectOf } from "../status.ts";

it("reads images, how they changed and which are accepted", () => {
	const text = [
		" M a/one.png",
		"M  a/two.png",
		"MM a/three.png",
		"?? a/new.png",
		"A  a/added.png",
		" D a/gone.png",
		"D  a/removed.png",
		" M src/code.ts",
		"UU a/conflict.png",
		"",
	].join("\0");
	assert.deepEqual(imagesOfStatus(text), [
		{ path: "a/added.png", change: "added", accepted: true },
		{ path: "a/gone.png", change: "deleted", accepted: false },
		{ path: "a/new.png", change: "added", accepted: false },
		{ path: "a/one.png", change: "modified", accepted: false },
		{ path: "a/removed.png", change: "deleted", accepted: true },
		{ path: "a/three.png", change: "modified", accepted: false },
		{ path: "a/two.png", change: "modified", accepted: true },
	]);
});

it("names an image by its test", () => {
	assert.equal(subjectOf("webpage-observer/snapshots/arwag.spec.js/arwag-spec-1-chromium-docker.png"), "arwag");
	assert.equal(subjectOf("tests/home.spec.ts-snapshots/hero-chromium-darwin.png"), "home");
	assert.equal(subjectOf("docs/logo.png"), "logo");
});
