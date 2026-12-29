// The viewer of one changed image: its two sides (the last commit's and the working copy's) and five ways to compare
// them: side by side (scrolled together through the row alignment, so content that only moved stays level), swipe,
// onion skin, blink and the diff mask. The changes the comparison found are boxes on the images, marks on a strip
// beside them (the whole height at a glance), and steps (previous, next) that scroll to each. With Comment on, a box
// dragged on the new image is what a comment is about.

import { Button, IconButton, SegmentedControl, Text, Tooltip } from "@earendil-works/elanor-react";
import { ChatBubbleIcon, ChevronLeftIcon, ChevronRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type CSSProperties,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type Comparison, newRowToOld, oldRowToNew, type Rect, type Region } from "./diff.ts";
import { messages } from "./messages.ts";
import { type Decoded, MASK_STRIP_ROWS, maskStrip } from "./pixels.ts";
import styles from "./review.module.css";

/** How the viewer compares the two sides. */
export type Mode = "side" | "swipe" | "onion" | "blink" | "mask";

/** The modes in the order the control and the keys 1 to 5 give them. */
export const MODES: readonly Mode[] = ["side", "swipe", "onion", "blink", "mask"];

/** The free edge around an image in its scroller, in CSS pixels (`.scroller`'s padding): a box at the image's edge fits. */
const EDGE = 8;

/** How large the images show: fitted to the viewer's width, or a scale (1: one image pixel per CSS pixel). */
export type Zoom = "fit" | number;

/** The scales zooming steps through. */
const ZOOMS = [0.125, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8];

/** What the viewer is told from outside: the sides, the comparison and the controls the pane keeps. */
export type ViewerProps = {
	readonly old: Decoded | null;
	readonly next: Decoded | null;
	readonly comparison: Comparison;
	readonly mode: Mode;
	readonly onMode: (mode: Mode) => void;
	readonly zoom: Zoom;
	readonly onZoom: (zoom: Zoom) => void;
	readonly region: number;
	readonly onRegion: (region: number) => void;
	/** Bumped by a key that steps through the changes: the viewer scrolls to the current one again. */
	readonly jump: number;
	readonly flipped: boolean;
	readonly commenting: boolean;
	readonly onCommenting: (on: boolean) => void;
	readonly box: Rect | undefined;
	readonly onBox: (box: Rect | undefined) => void;
	/** The comment form, drawn under the controls while a box is picked. */
	readonly form: ReactNode;
};

/** The viewer (see the file's head). */
export function Viewer(props: ViewerProps) {
	const { t } = useMessages(messages);
	const { old, next, comparison, mode, onMode, zoom, onZoom, region, onRegion, commenting, onCommenting } = props;
	const regions = comparison.regions;
	const width = Math.max(old?.pixels.width ?? 0, next?.pixels.width ?? 0);
	const stage = useRef<HTMLDivElement>(null);
	const stageWidth = useWidth(stage);
	// Side by side halves the width each side gets; a strip of marks and the scrollbars take some.
	const room = Math.max(80, (mode === "side" ? stageWidth / 2 : stageWidth) - 32 - 2 * EDGE);
	const scale = zoom === "fit" ? Math.min(1, room / Math.max(1, width)) : zoom;
	const share =
		(comparison.changedPixels /
			Math.max(
				1,
				Math.max(next?.pixels.width ?? 0, old?.pixels.width ?? 0) *
					Math.max(next?.pixels.height ?? 0, old?.pixels.height ?? 0),
			)) *
		100;
	const step = (by: number) => {
		if (regions.length === 0) return;
		onRegion((region + by + regions.length) % regions.length);
	};
	const zoomBy = (by: number) => {
		const now = scale;
		const index =
			by > 0 ? ZOOMS.findIndex((each) => each > now + 1e-6) : findLastIndex(ZOOMS, (each) => each < now - 1e-6);
		const picked = ZOOMS[index];
		if (picked !== undefined) onZoom(picked);
	};
	const current = regions[region];
	return (
		<div className={styles.viewer}>
			<div className={styles.controls}>
				<SegmentedControl.Root<Mode>
					aria-label={t("modes")}
					density="compact"
					value={[mode]}
					onValueChange={([picked]) => {
						if (picked !== undefined) onMode(picked);
					}}
				>
					{MODES.map((each, index) => (
						<SegmentedControl.Item data-imagediff-mode={each} key={each} value={each}>
							<span title={`${t(each)} (${index + 1})`}>{t(each)}</span>
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				<div className={styles.group}>
					<Button
						density="compact"
						hierarchy={zoom === "fit" ? "secondary" : "tertiary"}
						onClick={() => onZoom("fit")}
					>
						{t("fit")}
					</Button>
					<Button density="compact" hierarchy={zoom === 1 ? "secondary" : "tertiary"} onClick={() => onZoom(1)}>
						{t("actual")}
					</Button>
					<Hinted label={t("zoomOut")}>
						<IconButton aria-label={t("zoomOut")} hierarchy="tertiary" onClick={() => zoomBy(-1)}>
							<span className={styles.glyph}>−</span>
						</IconButton>
					</Hinted>
					<Text className={styles.scale}>{Math.round(scale * 100)}%</Text>
					<Hinted label={t("zoomIn")}>
						<IconButton aria-label={t("zoomIn")} hierarchy="tertiary" onClick={() => zoomBy(1)}>
							<span className={styles.glyph}>+</span>
						</IconButton>
					</Hinted>
				</div>
				<div className={styles.group}>
					<Hinted label={t("previousRegion")}>
						<IconButton
							aria-label={t("previousRegion")}
							disabled={regions.length === 0}
							hierarchy="tertiary"
							onClick={() => step(-1)}
						>
							<ChevronLeftIcon />
						</IconButton>
					</Hinted>
					<Text className={styles.regionAt} data-imagediff-regions={regions.length}>
						{regions.length === 0 ? t("noRegions") : t("region", region + 1, regions.length)}
						{current === undefined ? null : <span className={styles[current.kind]}> · {t(current.kind)}</span>}
					</Text>
					<Hinted label={t("nextRegion")}>
						<IconButton
							aria-label={t("nextRegion")}
							disabled={regions.length === 0}
							hierarchy="tertiary"
							onClick={() => step(1)}
						>
							<ChevronRightIcon />
						</IconButton>
					</Hinted>
				</div>
				<Hinted label={t("commentHint")}>
					<Button
						data-imagediff-comment-mode={commenting ? "on" : "off"}
						density="compact"
						disabled={next === null}
						hierarchy={commenting ? "secondary" : "tertiary"}
						iconStart={<ChatBubbleIcon />}
						onClick={() => onCommenting(!commenting)}
					>
						{t("comment")}
					</Button>
				</Hinted>
				{current === undefined || next === null ? null : (
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={() => props.onBox(current.kind === "removed" ? { ...current.new, height: 1 } : current.new)}
					>
						{t("commentRegion")}
					</Button>
				)}
			</div>
			<div className={styles.facts}>
				<Text className={styles.fact}>
					{t("old")}: {old === null ? t("none") : t("size", old.pixels.width, old.pixels.height)}
				</Text>
				<Text className={styles.fact}>
					{t("new")}: {next === null ? t("none") : t("size", next.pixels.width, next.pixels.height)}
				</Text>
				<Text className={styles.fact}>{t("changedShare", formatShare(share))}</Text>
				{comparison.positional ? <Text className={styles.warning}>{t("positional")}</Text> : null}
			</div>
			{props.form}
			<div className={styles.stage} ref={stage}>
				{mode === "side" ? <SideBySide {...props} scale={scale} /> : <Overlaid {...props} scale={scale} />}
			</div>
		</div>
	);
}

/** The viewer's props with the scale the images draw at. */
type Scaled = ViewerProps & { readonly scale: number };

/** The two sides in two columns, scrolled together through the row alignment. */
function SideBySide({ old, next, comparison, scale, region, jump, commenting, box, onBox }: Scaled) {
	const { t } = useMessages(messages);
	const left = useRef<HTMLDivElement>(null);
	const right = useRef<HTMLDivElement>(null);
	// The pane whose scroll the other one follows right now: the one the reader scrolls.
	const leading = useRef<HTMLDivElement | null>(null);
	const follow = useCallback(
		(from: HTMLDivElement, to: HTMLDivElement, map: (y: number) => number) => {
			if (leading.current !== null && leading.current !== from) return;
			leading.current = from;
			const middle = (from.scrollTop + from.clientHeight / 2 - EDGE) / scale;
			to.scrollTop = map(middle) * scale + EDGE - to.clientHeight / 2;
			to.scrollLeft = from.scrollLeft;
			window.clearTimeout(releaseTimer.current);
			releaseTimer.current = window.setTimeout(() => {
				leading.current = null;
			}, 120);
		},
		[scale],
	);
	const releaseTimer = useRef(0);
	const hunks = comparison.hunks;
	const current = comparison.regions[region];
	useScrollTo(right, current?.new, scale, jump, region);
	useScrollTo(left, current?.old, scale, jump, region);
	return (
		<div className={styles.columns}>
			<Column label={t("old")}>
				<div
					className={styles.scroller}
					data-imagediff-side="old"
					onScroll={(event) =>
						right.current && follow(event.currentTarget, right.current, (y) => oldRowToNew(hunks, y))
					}
					ref={left}
				>
					<Canvas pixels={old} scale={scale} width={old?.pixels.width ?? next?.pixels.width ?? 0}>
						{old === null ? <Missing /> : <img alt="" className={styles.image} draggable={false} src={old.url} />}
						<Boxes
							rects={comparison.regions.map((each) => each.old)}
							kinds={comparison.regions}
							active={region}
							scale={scale}
						/>
					</Canvas>
				</div>
			</Column>
			<Column label={t("new")}>
				<div
					className={styles.scroller}
					data-imagediff-side="new"
					onScroll={(event) =>
						left.current && follow(event.currentTarget, left.current, (y) => newRowToOld(hunks, y))
					}
					ref={right}
				>
					<Canvas pixels={next} scale={scale} width={next?.pixels.width ?? old?.pixels.width ?? 0}>
						{next === null ? (
							<Missing />
						) : (
							<img alt="" className={styles.image} draggable={false} src={next.url} />
						)}
						<Boxes
							rects={comparison.regions.map((each) => each.new)}
							kinds={comparison.regions}
							active={region}
							scale={scale}
						/>
						<Picker active={commenting && next !== null} box={box} onBox={onBox} scale={scale} />
					</Canvas>
				</div>
				<Marks
					comparison={comparison}
					height={next?.pixels.height ?? old?.pixels.height ?? 1}
					region={region}
					scale={scale}
					scroller={right}
				/>
			</Column>
		</div>
	);
}

/** A column of side by side: its label over it. */
function Column({ label, children }: { readonly label: string; readonly children: ReactNode }) {
	return (
		<div className={styles.column}>
			<Text className={styles.columnLabel}>{label}</Text>
			<div className={styles.columnBody}>{children}</div>
		</div>
	);
}

/** The sides one over the other: swipe, onion skin, blink or the diff mask. */
function Overlaid({ old, next, comparison, mode, scale, region, jump, flipped, commenting, box, onBox }: Scaled) {
	const { t } = useMessages(messages);
	const scroller = useRef<HTMLDivElement>(null);
	const [swipe, setSwipe] = useState(50);
	const [opacity, setOpacity] = useState(50);
	const [playing, setPlaying] = useState(true);
	const [blinkOld, setBlinkOld] = useState(false);
	useEffect(() => {
		if (mode !== "blink" || !playing) return;
		const timer = window.setInterval(() => setBlinkOld((was) => !was), 550);
		return () => window.clearInterval(timer);
	}, [mode, playing]);
	const width = Math.max(old?.pixels.width ?? 0, next?.pixels.width ?? 0);
	const height = Math.max(old?.pixels.height ?? 0, next?.pixels.height ?? 0);
	const current = comparison.regions[region];
	useScrollTo(scroller, current?.new, scale, jump, region);
	// What shows of the new side over the old one.
	const showOld = flipped || (mode === "blink" && blinkOld);
	const newStyle: CSSProperties =
		mode === "swipe"
			? { clipPath: `inset(0 0 0 ${swipe}%)` }
			: mode === "onion"
				? { opacity: opacity / 100 }
				: mode === "mask"
					? { opacity: 0.3, filter: "grayscale(1)" }
					: {};
	// Dragging across the image moves the swipe's line, unless a comment's box is being drawn.
	const dragSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (mode !== "swipe" || commenting || event.buttons !== 1) return;
		const bounds = event.currentTarget.getBoundingClientRect();
		setSwipe(Math.max(0, Math.min(100, ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * 100)));
	};
	return (
		<div className={styles.overlaid}>
			{mode === "swipe" ? (
				<label className={styles.slider}>
					<Text className={styles.fact}>{t("swipeAt")}</Text>
					<input
						aria-label={t("swipeAt")}
						max={100}
						min={0}
						onChange={(event) => setSwipe(Number(event.target.value))}
						type="range"
						value={swipe}
					/>
				</label>
			) : mode === "onion" ? (
				<label className={styles.slider}>
					<Text className={styles.fact}>{t("onionAt")}</Text>
					<input
						aria-label={t("onionAt")}
						max={100}
						min={0}
						onChange={(event) => setOpacity(Number(event.target.value))}
						type="range"
						value={opacity}
					/>
				</label>
			) : mode === "blink" ? (
				<div className={styles.slider}>
					<Button density="compact" hierarchy="tertiary" onClick={() => setPlaying((was) => !was)}>
						{playing ? t("blinkPause") : t("blinkPlay")}
					</Button>
					<Text className={styles.fact}>{showOld ? t("old") : t("new")}</Text>
				</div>
			) : null}
			<div className={styles.overlaidBody}>
				<div className={styles.scroller} data-imagediff-side="both" ref={scroller}>
					<Canvas height={height} pixels={null} scale={scale} width={width}>
						<div className={styles.layers} onPointerDown={dragSwipe} onPointerMove={dragSwipe}>
							{old === null || mode === "mask" ? null : (
								<img alt="" className={styles.image} draggable={false} src={old.url} />
							)}
							{next === null ? null : (
								<img
									alt=""
									className={styles.image}
									draggable={false}
									src={next.url}
									style={{ ...newStyle, visibility: showOld && mode !== "mask" ? "hidden" : "visible" }}
								/>
							)}
							{mode === "swipe" ? <div className={styles.swipeLine} style={{ left: `${swipe}%` }} /> : null}
							{mode === "mask" && next !== null ? (
								<Mask
									comparison={comparison}
									height={next.pixels.height}
									width={next.pixels.width}
									scale={scale}
								/>
							) : null}
							<Boxes
								rects={comparison.regions.map((each) => each.new)}
								kinds={comparison.regions}
								active={region}
								scale={scale}
							/>
							<Picker active={commenting && next !== null} box={box} onBox={onBox} scale={scale} />
						</div>
					</Canvas>
				</div>
				<Marks
					comparison={comparison}
					height={next?.pixels.height ?? height}
					region={region}
					scale={scale}
					scroller={scroller}
				/>
			</div>
		</div>
	);
}

/** An image's area at `scale`: `width` × the side's height (or `height`), its children drawn over it. */
function Canvas({
	pixels,
	width,
	height,
	scale,
	children,
}: {
	readonly pixels: Decoded | null;
	readonly width: number;
	readonly height?: number;
	readonly scale: number;
	readonly children: ReactNode;
}) {
	const tall = height ?? pixels?.pixels.height ?? 0;
	return (
		<div
			className={styles.canvas}
			style={{
				width: `${width * scale}px`,
				height: `${Math.max(tall, 24) * scale}px`,
				["--scale" as string]: scale,
			}}
		>
			{children}
		</div>
	);
}

/** Where a side has no file. */
function Missing() {
	const { t } = useMessages(messages);
	return <Text className={styles.missing}>{t("none")}</Text>;
}

/** The changes' boxes on a side (`rects`, that side's), the current one (`active`) stronger. */
function Boxes({
	rects,
	kinds,
	active,
	scale,
}: {
	readonly rects: readonly Rect[];
	readonly kinds: readonly Region[];
	readonly active: number;
	readonly scale: number;
}) {
	return (
		<>
			{rects.map((rect, index) => {
				const kind = kinds[index]!.kind;
				// A side without rows of the change shows where they were or went: a line.
				const flat = rect.height === 0;
				const pad = 3;
				return (
					<div
						className={`${styles.box} ${styles[`box_${kind}`]} ${index === active ? styles.boxActive : ""} ${flat ? styles.boxFlat : ""}`}
						data-imagediff-box={index}
						key={`${index}:${rect.x}:${rect.y}`}
						style={{
							left: `${rect.x * scale - pad}px`,
							top: `${rect.y * scale - pad}px`,
							width: `${rect.width * scale + 2 * pad}px`,
							height: flat ? "0px" : `${rect.height * scale + 2 * pad}px`,
						}}
					/>
				);
			})}
		</>
	);
}

/** The diff mask over the new image: its changed pixels, drawn in strips as they come into use. */
function Mask({
	comparison,
	width,
	height,
	scale,
}: {
	readonly comparison: Comparison;
	readonly width: number;
	readonly height: number;
	readonly scale: number;
}) {
	const strips = useMemo(() => {
		const count = Math.ceil(height / MASK_STRIP_ROWS);
		return Array.from({ length: count }, (_, index) => ({
			index,
			url: maskStrip(comparison.mask, width, height, index),
		}));
	}, [comparison, width, height]);
	return (
		<>
			{strips.map(({ index, url }) =>
				url === undefined ? null : (
					<img
						alt=""
						className={styles.maskStrip}
						draggable={false}
						key={index}
						src={url}
						style={{ top: `${index * MASK_STRIP_ROWS * scale}px`, width: `${width * scale}px` }}
					/>
				),
			)}
		</>
	);
}

/** Where comment boxes are dragged: over the new image while `active`, the picked box drawn. */
function Picker({
	active,
	box,
	onBox,
	scale,
}: {
	readonly active: boolean;
	readonly box: Rect | undefined;
	readonly onBox: (box: Rect | undefined) => void;
	readonly scale: number;
}) {
	const start = useRef<{ x: number; y: number } | undefined>(undefined);
	const [drawing, setDrawing] = useState<Rect | undefined>(undefined);
	const at = (event: ReactPointerEvent<HTMLDivElement>) => {
		const bounds = event.currentTarget.getBoundingClientRect();
		return {
			x: Math.max(0, (event.clientX - bounds.left) / scale),
			y: Math.max(0, (event.clientY - bounds.top) / scale),
		};
	};
	const rectOf = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
		x: Math.round(Math.min(a.x, b.x)),
		y: Math.round(Math.min(a.y, b.y)),
		width: Math.max(1, Math.round(Math.abs(a.x - b.x))),
		height: Math.max(1, Math.round(Math.abs(a.y - b.y))),
	});
	const shown = drawing ?? box;
	return (
		<>
			{active ? (
				<div
					className={styles.picker}
					data-imagediff-picker=""
					onPointerDown={(event) => {
						event.currentTarget.setPointerCapture(event.pointerId);
						start.current = at(event);
						setDrawing(undefined);
					}}
					onPointerMove={(event) => {
						if (start.current !== undefined) setDrawing(rectOf(start.current, at(event)));
					}}
					onPointerUp={(event) => {
						if (start.current === undefined) return;
						const rect = rectOf(start.current, at(event));
						start.current = undefined;
						setDrawing(undefined);
						onBox(rect);
					}}
				/>
			) : null}
			{shown === undefined ? null : (
				<div
					className={styles.pickedBox}
					style={{
						left: `${shown.x * scale}px`,
						top: `${shown.y * scale}px`,
						width: `${shown.width * scale}px`,
						height: `${shown.height * scale}px`,
					}}
				/>
			)}
		</>
	);
}

/**
 * The strip of marks beside a scroller: each change at its height along the whole image, the part in view, and a
 * click that scrolls there.
 */
function Marks({
	comparison,
	height,
	region,
	scroller,
	scale,
}: {
	readonly comparison: Comparison;
	readonly height: number;
	readonly region: number;
	readonly scroller: RefObject<HTMLDivElement | null>;
	readonly scale: number;
}) {
	// What is in view, and how tall the scrolled area is: the strip stands for it, so a mark sits level with its change.
	const [view, setView] = useState({ top: 0, size: 1, total: 1 });
	useEffect(() => {
		const element = scroller.current;
		if (element === null) return;
		const update = () => {
			const total = Math.max(1, element.scrollHeight, element.clientHeight);
			setView({ top: element.scrollTop / total, size: Math.min(1, element.clientHeight / total), total });
		};
		update();
		element.addEventListener("scroll", update, { passive: true });
		// The content grows and shrinks with the zoom: its size changes what is in view.
		const observer = new ResizeObserver(update);
		observer.observe(element);
		if (element.firstElementChild !== null) observer.observe(element.firstElementChild);
		return () => {
			element.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [scroller]);
	// A change's height in the strip: its rows at the scale, as a share of the scrolled area.
	const share = (pixels: number) => pixels / Math.max(1, view.total, height * scale + 2 * EDGE);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: a shortcut beside the scrollbar; n and p step through the changes
		// biome-ignore lint/a11y/noStaticElementInteractions: as above
		<div
			className={styles.marks}
			data-imagediff-marks=""
			onClick={(event) => {
				const element = scroller.current;
				if (element === null) return;
				const bounds = event.currentTarget.getBoundingClientRect();
				const at = (event.clientY - bounds.top) / Math.max(1, bounds.height);
				element.scrollTop = at * Math.max(element.scrollHeight, element.clientHeight) - element.clientHeight / 2;
			}}
		>
			<div className={styles.markView} style={{ top: `${view.top * 100}%`, height: `${view.size * 100}%` }} />
			{comparison.regions.map((each, index) => (
				<div
					className={`${styles.mark} ${styles[`mark_${each.kind}`]} ${index === region ? styles.markActive : ""}`}
					key={`${index}:${each.new.y}`}
					style={{
						top: `${share(each.new.y * scale + EDGE) * 100}%`,
						height: `max(3px, ${share(Math.max(each.new.height, 1) * scale) * 100}%)`,
					}}
				/>
			))}
		</div>
	);
}

/** Scrolls `scroller` so `rect` (at `scale`) is in the middle, whenever the region or `jump` changes. */
function useScrollTo(
	scroller: RefObject<HTMLDivElement | null>,
	rect: Rect | undefined,
	scale: number,
	jump: number,
	region: number,
): void {
	const latest = useRef(rect);
	latest.current = rect;
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls on a step through the changes, not on each render
	useLayoutEffect(() => {
		const element = scroller.current;
		const target = latest.current;
		if (element === null || target === undefined) return;
		const top = (target.y + target.height / 2) * scale + EDGE - element.clientHeight / 2;
		const left = (target.x + target.width / 2) * scale + EDGE - element.clientWidth / 2;
		element.scrollTo({ top: Math.max(0, top), left: Math.max(0, left), behavior: "smooth" });
	}, [jump, region, scale, scroller]);
}

/** The width of `ref`'s element, followed as it changes. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return;
		setWidth(element.clientWidth);
		const observer = new ResizeObserver(() => setWidth(element.clientWidth));
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return width;
}

/** `label` as a tooltip over `children`. */
function Hinted({ label, children }: { readonly label: string; readonly children: ReactNode }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={<span className={styles.hinted} />}>{children}</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/** A share in percent as people read it: "0.012%" for a few pixels, "37%" for many. */
function formatShare(share: number): string {
	if (share === 0) return "0%";
	if (share < 0.01) return "<0.01%";
	if (share < 1) return `${share.toFixed(2)}%`;
	return `${Math.round(share)}%`;
}

/** The last index of `items` where `test` holds, -1 for none. */
function findLastIndex<T>(items: readonly T[], test: (item: T) => boolean): number {
	for (let index = items.length - 1; index >= 0; index--) if (test(items[index]!)) return index;
	return -1;
}
