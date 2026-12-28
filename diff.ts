// Two images compared row by row, as a text diff compares lines: each row is hashed, the longest common run of equal
// rows is found (Myers), and what is left are hunks: rows of the old image replaced by rows of the new one. So content
// inserted into a tall page reads as an insertion, and everything below it that only moved counts as unchanged. Inside a
// hunk, rows are paired by position and compared pixel by pixel; rows beyond the shorter side are inserted (new) or
// removed (old). Every difference counts: no tolerance, no anti-aliasing allowance. Pure: the page and the tests use it.

/** An image's pixels: RGBA, row after row. */
export type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };

/** A rectangle of an image, in its pixels. */
export type Rect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** Rows `[oldStart, oldEnd)` of the old image replaced by rows `[newStart, newEnd)` of the new one. */
export type Hunk = {
	readonly oldStart: number;
	readonly oldEnd: number;
	readonly newStart: number;
	readonly newEnd: number;
};

/**
 * One place that changed: where it is in the new image and in the old one (a height of 0 where that side has no rows
 * of it), how it changed (`changed`: rows of both differ; `inserted`: rows only the new image has; `removed`: rows only
 * the old one had) and how many pixels differ.
 */
export type Region = {
	readonly kind: "changed" | "inserted" | "removed";
	readonly new: Rect;
	readonly old: Rect;
	readonly pixels: number;
};

/**
 * What a comparison found: the hunks, the regions (top to bottom), how many pixels differ, the changed pixels of the
 * new image (`mask`, one byte per pixel: 1 changed) and whether the row alignment gave up and paired rows by position
 * (`positional`: too many differences to align).
 */
export type Comparison = {
	readonly hunks: readonly Hunk[];
	readonly regions: readonly Region[];
	readonly changedPixels: number;
	readonly mask: Uint8Array;
	readonly positional: boolean;
};

/** Paired rows that are equal for this many in a row split a hunk's region in two. */
const SPLIT_ROWS = 8;

/** The most differences the row alignment looks for before it pairs rows by position. */
const ALIGN_MAX = 1500;

/** Compares `old` with `next` (see the file's head). */
export function compare(old: Pixels, next: Pixels): Comparison {
	const oldRows = rowHashes(old);
	const newRows = rowHashes(next);
	const aligned = alignRows(oldRows, newRows);
	const mask = new Uint8Array(next.width * next.height);
	const regions: Region[] = [];
	let changedPixels = 0;
	for (const hunk of aligned.hunks) {
		const found = hunkRegions(old, next, hunk, mask);
		changedPixels += found.pixels;
		regions.push(...found.regions);
	}
	return { hunks: aligned.hunks, regions, changedPixels, mask, positional: aligned.positional };
}

/** Each row's hash, two 32-bit FNV-1a variants folded into one number: equal rows hash equal, others almost never. */
export function rowHashes({ width, height, data }: Pixels): Float64Array {
	const hashes = new Float64Array(height);
	const view = new Uint32Array(data.buffer, data.byteOffset, (data.byteLength / 4) | 0);
	for (let y = 0; y < height; y++) {
		let a = 0x811c9dc5 ^ width;
		let b = 0x01000193 ^ (width * 31);
		const start = y * width;
		for (let x = 0; x < width; x++) {
			const pixel = view[start + x]!;
			a = Math.imul(a ^ pixel, 0x01000193);
			b = Math.imul(b ^ (pixel >>> 7) ^ (pixel << 11), 0x5bd1e995);
		}
		hashes[y] = (a >>> 0) * 2 ** 21 + ((b >>> 0) & 0x1fffff);
	}
	return hashes;
}

/**
 * The hunks between row hashes `a` and `b`, by patience diff: the common start and end trimmed, then the rows that occur
 * once in each side serve as anchors (the longest run of them in the same order on both), and each stretch between two
 * anchors is aligned the same way; a stretch without such rows is aligned by Myers' algorithm, and past `ALIGN_MAX`
 * differences paired by position (`positional`). Linear in memory, and it keeps content that moved far (a reordered
 * list) aligned.
 */
export function alignRows(
	a: ArrayLike<number>,
	b: ArrayLike<number>,
): { readonly hunks: Hunk[]; readonly positional: boolean } {
	const pairs: number[] = [];
	let positional = false;
	// Stretches still to align, as [fromA, toA, fromB, toB]; each found pair goes into `pairs`.
	const stack: [number, number, number, number][] = [[0, a.length, 0, b.length]];
	while (stack.length > 0) {
		let [fromA, toA, fromB, toB] = stack.pop()!;
		while (fromA < toA && fromB < toB && a[fromA] === b[fromB]) pairs.push(fromA++, fromB++);
		while (toA > fromA && toB > fromB && a[toA - 1] === b[toB - 1]) pairs.push(--toA, --toB);
		if (fromA === toA || fromB === toB) continue;
		const anchors = uniqueAnchors(a, b, fromA, toA, fromB, toB);
		if (anchors.length > 0) {
			let lastA = fromA;
			let lastB = fromB;
			for (let at = 0; at < anchors.length; at += 2) {
				const anchorA = anchors[at]!;
				const anchorB = anchors[at + 1]!;
				if (anchorA > lastA || anchorB > lastB) stack.push([lastA, anchorA, lastB, anchorB]);
				pairs.push(anchorA, anchorB);
				lastA = anchorA + 1;
				lastB = anchorB + 1;
			}
			if (toA > lastA || toB > lastB) stack.push([lastA, toA, lastB, toB]);
			continue;
		}
		const script = myers(a, b, fromA, toA, fromB, toB, ALIGN_MAX);
		if (script === undefined) {
			positional = true;
			continue;
		}
		for (const each of script) pairs.push(each);
	}
	// The pairs in order of the old side (the new side's order is the same: every step keeps both in order).
	const ordered: [number, number][] = [];
	for (let at = 0; at < pairs.length; at += 2) ordered.push([pairs[at]!, pairs[at + 1]!]);
	ordered.sort((x, y) => x[0] - y[0]);
	const flat = new Int32Array(ordered.length * 2);
	ordered.forEach(([i, j], at) => {
		flat[at * 2] = i;
		flat[at * 2 + 1] = j;
	});
	return { hunks: hunksOf(flat, 0, a.length, 0, b.length), positional };
}

/**
 * The anchors of `a[fromA, toA)` and `b[fromB, toB)`: the rows that occur exactly once in each, the longest run of them
 * in the same order on both sides (patience sorting), as `[i, j]` pairs, flat, in order.
 */
function uniqueAnchors(
	a: ArrayLike<number>,
	b: ArrayLike<number>,
	fromA: number,
	toA: number,
	fromB: number,
	toB: number,
): number[] {
	// Per hash: how often in a, its row there, how often in b, its row there.
	const seen = new Map<number, [number, number, number, number]>();
	for (let i = fromA; i < toA; i++) {
		const entry = seen.get(a[i]!);
		if (entry === undefined) seen.set(a[i]!, [1, i, 0, -1]);
		else entry[0]++;
	}
	for (let j = fromB; j < toB; j++) {
		const entry = seen.get(b[j]!);
		if (entry === undefined) continue;
		entry[2]++;
		entry[3] = j;
	}
	const matches: [number, number][] = [];
	for (const [countA, i, countB, j] of seen.values()) if (countA === 1 && countB === 1) matches.push([i, j]);
	if (matches.length === 0) return [];
	matches.sort((x, y) => x[0] - y[0]);
	// The longest increasing run of the new side's rows, by patience sorting: piles' tops, and each match's predecessor.
	const tops: number[] = [];
	const before = new Int32Array(matches.length).fill(-1);
	for (let at = 0; at < matches.length; at++) {
		const j = matches[at]![1];
		let low = 0;
		let high = tops.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (matches[tops[middle]!]![1] < j) low = middle + 1;
			else high = middle;
		}
		if (low > 0) before[at] = tops[low - 1]!;
		tops[low] = at;
	}
	const run: number[] = [];
	for (let at = tops.at(-1) ?? -1; at >= 0; at = before[at]!) run.push(matches[at]![1], matches[at]![0]);
	return run.reverse();
}

/**
 * The equal pairs of `a[fromA, toA)` and `b[fromB, toB)` on a shortest edit script, in order, as `[i, j]` (one array,
 * flat); none past `max` differences.
 */
function myers(
	a: ArrayLike<number>,
	b: ArrayLike<number>,
	fromA: number,
	toA: number,
	fromB: number,
	toB: number,
	max: number,
): Int32Array | undefined {
	const n = toA - fromA;
	const m = toB - fromB;
	const limit = Math.min(max, n + m);
	const offset = limit + 1;
	const v = new Int32Array(2 * limit + 3);
	const trace: Int32Array[] = [];
	for (let d = 0; d <= limit; d++) {
		trace.push(v.slice());
		for (let k = -d; k <= d; k += 2) {
			let x =
				k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
					? v[offset + k + 1]!
					: v[offset + k - 1]! + 1;
			let y = x - k;
			while (x < n && y < m && a[fromA + x] === b[fromB + y]) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) return backtrack(trace, offset, d, n, m, a, b, fromA, fromB);
		}
	}
	return undefined;
}

/** The equal pairs of the path Myers found at `d` (see `myers`), walked back from the end. */
function backtrack(
	trace: readonly Int32Array[],
	offset: number,
	depth: number,
	n: number,
	m: number,
	a: ArrayLike<number>,
	b: ArrayLike<number>,
	fromA: number,
	fromB: number,
): Int32Array {
	const pairs: number[] = [];
	let x = n;
	let y = m;
	for (let d = depth; d >= 0; d--) {
		const before = trace[d]!;
		const k = x - y;
		const previousK =
			d === 0 ? 0 : k === -d || (k !== d && before[offset + k - 1]! < before[offset + k + 1]!) ? k + 1 : k - 1;
		const previousX = d === 0 ? 0 : before[offset + previousK]!;
		const previousY = previousX - previousK;
		while (x > previousX && y > previousY && a[fromA + x - 1] === b[fromB + y - 1]) {
			x--;
			y--;
			pairs.push(fromB + y, fromA + x);
		}
		if (d === 0) {
			while (x > 0 && y > 0) {
				x--;
				y--;
				pairs.push(fromB + y, fromA + x);
			}
			break;
		}
		x = previousX;
		y = previousY;
	}
	pairs.reverse();
	return Int32Array.from(pairs);
}

/** The hunks between the equal pairs of `script` inside `[fromA, toA)` and `[fromB, toB)`. */
function hunksOf(script: Int32Array, fromA: number, toA: number, fromB: number, toB: number): Hunk[] {
	const hunks: Hunk[] = [];
	let i = fromA;
	let j = fromB;
	for (let at = 0; at < script.length; at += 2) {
		const pairA = script[at]!;
		const pairB = script[at + 1]!;
		if (pairA > i || pairB > j) hunks.push({ oldStart: i, oldEnd: pairA, newStart: j, newEnd: pairB });
		i = pairA + 1;
		j = pairB + 1;
	}
	if (i < toA || j < toB) hunks.push({ oldStart: i, oldEnd: toA, newStart: j, newEnd: toB });
	return hunks;
}

/**
 * Hunk `hunk`'s regions, its changed pixels marked in `mask` (the new image's): its paired rows compared pixel by
 * pixel, split where `SPLIT_ROWS` of them are equal; rows beyond the shorter side one inserted or removed region.
 */
function hunkRegions(
	old: Pixels,
	next: Pixels,
	hunk: Hunk,
	mask: Uint8Array,
): { readonly regions: Region[]; readonly pixels: number } {
	const regions: Region[] = [];
	let pixels = 0;
	const oldLength = hunk.oldEnd - hunk.oldStart;
	const newLength = hunk.newEnd - hunk.newStart;
	const paired = Math.min(oldLength, newLength);
	const oldView = new Uint32Array(old.data.buffer, old.data.byteOffset, (old.data.byteLength / 4) | 0);
	const newView = new Uint32Array(next.data.buffer, next.data.byteOffset, (next.data.byteLength / 4) | 0);
	const width = Math.max(old.width, next.width);
	// The open region of paired rows: its first row (of the pair), its last changed row, its columns and pixels.
	let open: { first: number; last: number; left: number; right: number; pixels: number } | undefined;
	const close = () => {
		if (open === undefined) return;
		const height = open.last - open.first + 1;
		regions.push({
			kind: "changed",
			new: { x: open.left, y: hunk.newStart + open.first, width: open.right - open.left + 1, height },
			old: { x: open.left, y: hunk.oldStart + open.first, width: open.right - open.left + 1, height },
			pixels: open.pixels,
		});
		pixels += open.pixels;
		open = undefined;
	};
	for (let row = 0; row < paired; row++) {
		const oldY = hunk.oldStart + row;
		const newY = hunk.newStart + row;
		let left = -1;
		let right = -1;
		let count = 0;
		for (let x = 0; x < width; x++) {
			const a = x < old.width ? oldView[oldY * old.width + x] : undefined;
			const b = x < next.width ? newView[newY * next.width + x] : undefined;
			if (a === b) continue;
			if (left < 0) left = x;
			right = x;
			count++;
			if (b !== undefined) mask[newY * next.width + x] = 1;
		}
		if (count === 0) {
			if (open !== undefined && row - open.last >= SPLIT_ROWS) close();
			continue;
		}
		if (open === undefined) open = { first: row, last: row, left, right, pixels: count };
		else {
			open.last = row;
			open.left = Math.min(open.left, left);
			open.right = Math.max(open.right, right);
			open.pixels += count;
		}
	}
	close();
	if (newLength > paired) {
		const y = hunk.newStart + paired;
		const height = newLength - paired;
		mask.fill(1, y * next.width, (y + height) * next.width);
		regions.push({
			kind: "inserted",
			new: { x: 0, y, width: next.width, height },
			old: { x: 0, y: hunk.oldStart + paired, width: old.width, height: 0 },
			pixels: height * next.width,
		});
		pixels += height * next.width;
	}
	if (oldLength > paired) {
		const y = hunk.oldStart + paired;
		const height = oldLength - paired;
		regions.push({
			kind: "removed",
			new: { x: 0, y: hunk.newStart + paired, width: next.width, height: 0 },
			old: { x: 0, y, width: old.width, height },
			pixels: height * old.width,
		});
		pixels += height * old.width;
	}
	return { regions, pixels };
}

/**
 * Row `y` of the new image as a row of the old one, through the hunks: rows that only moved keep their offset, a row
 * inside a hunk maps proportionally into the old rows it replaced. For keeping two views scrolled together.
 */
export function newRowToOld(hunks: readonly Hunk[], y: number): number {
	let shift = 0;
	for (const hunk of hunks) {
		if (y < hunk.newStart) break;
		if (y < hunk.newEnd) {
			const newLength = hunk.newEnd - hunk.newStart;
			const oldLength = hunk.oldEnd - hunk.oldStart;
			return hunk.oldStart + ((y - hunk.newStart) / newLength) * oldLength;
		}
		shift = hunk.oldEnd - hunk.newEnd;
	}
	return y + shift;
}

/** Row `y` of the old image as a row of the new one (the inverse of `newRowToOld`). */
export function oldRowToNew(hunks: readonly Hunk[], y: number): number {
	let shift = 0;
	for (const hunk of hunks) {
		if (y < hunk.oldStart) break;
		if (y < hunk.oldEnd) {
			const newLength = hunk.newEnd - hunk.newStart;
			const oldLength = hunk.oldEnd - hunk.oldStart;
			return hunk.newStart + ((y - hunk.oldStart) / oldLength) * newLength;
		}
		shift = hunk.newEnd - hunk.oldEnd;
	}
	return y + shift;
}

/** An empty image of `width` × `height`, every pixel transparent: the side that has no file. */
export function emptyPixels(width: number, height: number): Pixels {
	return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
