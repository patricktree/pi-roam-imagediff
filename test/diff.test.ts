// The row-aligned comparison: equal images have no regions; a changed spot is one tight region; rows inserted into a
// tall image read as an insertion with everything below only moved; removed rows as a removal; and the row mapping
// keeps moved rows together.
import assert from "node:assert/strict";
import { it } from "node:test";
import { alignRows, compare, newRowToOld, oldRowToNew, type Pixels } from "../diff.ts";

/** An image of `width` × `rows.length` whose row `y` is filled with the gray `rows[y]`. */
function striped(width: number, rows: readonly number[]): Pixels {
	const data = new Uint8ClampedArray(width * rows.length * 4);
	rows.forEach((gray, y) => {
		for (let x = 0; x < width; x++) data.set([gray, gray, gray, 255], (y * width + x) * 4);
	});
	return { width, height: rows.length, data };
}

/** A copy of `pixels` with the pixel at `x`, `y` red. */
function dotted(pixels: Pixels, x: number, y: number): Pixels {
	const data = pixels.data.slice();
	data.set([255, 0, 0, 255], (y * pixels.width + x) * 4);
	return { ...pixels, data };
}

const rows = Array.from({ length: 200 }, (_, y) => y % 251);

it("finds nothing in equal images", () => {
	const result = compare(striped(10, rows), striped(10, rows));
	assert.deepEqual(result.regions, []);
	assert.equal(result.changedPixels, 0);
});

it("finds a changed pixel as one region of one pixel", () => {
	const old = striped(10, rows);
	const result = compare(old, dotted(old, 3, 50));
	assert.equal(result.regions.length, 1);
	assert.deepEqual(result.regions[0], {
		kind: "changed",
		new: { x: 3, y: 50, width: 1, height: 1 },
		old: { x: 3, y: 50, width: 1, height: 1 },
		pixels: 1,
	});
	assert.equal(result.mask[50 * 10 + 3], 1);
	assert.equal(result.changedPixels, 1);
});

it("reads rows inserted into a tall image as an insertion, the rest only moved", () => {
	const inserted = [...rows.slice(0, 80), 300, 301, 302, 303, 304, ...rows.slice(80)].map((gray) => gray % 256);
	// Distinct grays for the inserted rows: none of them equals a row around it.
	const next = striped(
		10,
		inserted.map((gray, y) => (y >= 80 && y < 85 ? 252 + (y - 80) / 2 : gray)),
	);
	const result = compare(striped(10, rows), next);
	assert.equal(result.positional, false);
	assert.deepEqual(
		result.regions.map((region) => [region.kind, region.new.y, region.new.height]),
		[["inserted", 80, 5]],
	);
	assert.equal(newRowToOld(result.hunks, 150), 145);
	assert.equal(oldRowToNew(result.hunks, 145), 150);
});

it("reads removed rows as a removal", () => {
	const fewer = [...rows.slice(0, 40), ...rows.slice(43)];
	const result = compare(striped(10, rows), striped(10, fewer));
	assert.deepEqual(
		result.regions.map((region) => [region.kind, region.old.y, region.old.height, region.new.height]),
		[["removed", 40, 3, 0]],
	);
});

it("splits a hunk's region where enough paired rows are equal", () => {
	const old = striped(10, rows);
	const both = dotted(dotted(old, 1, 20), 1, 60);
	const result = compare(old, both);
	assert.equal(result.regions.length, 2);
});

it("aligns rows by their hashes", () => {
	assert.deepEqual(alignRows([1, 2, 3, 4], [1, 2, 9, 3, 4]).hunks, [
		{ oldStart: 2, oldEnd: 2, newStart: 2, newEnd: 3 },
	]);
	assert.deepEqual(alignRows([1, 2, 3], [1, 7, 3]).hunks, [{ oldStart: 1, oldEnd: 2, newStart: 1, newEnd: 2 }]);
	assert.deepEqual(alignRows([5, 1, 2], [1, 2]).hunks, [{ oldStart: 0, oldEnd: 1, newStart: 0, newEnd: 0 }]);
});

it("keeps a reordered list aligned through the rows that occur once", () => {
	// Ten blocks of distinct rows, separated by blank rows; the new image moves block 2 to the end.
	const block = (index: number) => Array.from({ length: 30 }, (_, row) => 1000 + index * 100 + row);
	const blank = Array.from({ length: 10 }, () => 0);
	const old = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((index) => [...block(index), ...blank]);
	const moved = [0, 1, 3, 4, 5, 6, 7, 8, 9, 2].flatMap((index) => [...block(index), ...blank]);
	const result = alignRows(old, moved);
	assert.equal(result.positional, false);
	const changedRows = result.hunks.reduce((sum, hunk) => sum + (hunk.newEnd - hunk.newStart), 0);
	assert.ok(changedRows <= 40, `only the moved block counts as changed, not ${changedRows} rows`);
});
