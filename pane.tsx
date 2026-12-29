// The Image changes pane, a side entry of a session view: the changed images of the git repository the view's
// conversation works in, as a queue to review. A list (to review, then accepted) beside the viewer of the picked one;
// Accept stages it, Undo accept unstages it, Revert restores the last commit's; each moves on to the next one to review.
// Under the list the commit of the accepted images, its message made from their tests' names. A comment on a box of an
// image goes to the session's agent as the reader's own message. The pane reads the repository as it opens, on
// Refresh, after each of its own changes and at each end of the agent's turn.

import { Button, IconButton, Text, TextArea, Tooltip } from "@earendil-works/elanor-react";
import { type Context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckIcon,
	ErrorLine,
	ImageIcon,
	NotAvailable,
	RefreshIcon,
	UndoIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type ChangedImage, type ImageBytes, ImageReview, type ImagesRead } from "./contract.ts";
import { type Comparison, compare, emptyPixels, type Rect } from "./diff.ts";
import { messages } from "./messages.ts";
import { type Decoded, decode, release } from "./pixels.ts";
import styles from "./review.module.css";
import { subjectOf } from "./status.ts";
import { MODES, type Mode, Viewer, type Zoom } from "./viewer.tsx";

/** What the pane reads of the review object: nothing followed, only its methods. */
const NO_READ = [] as const;

/** How long "Sent to the agent." shows, in milliseconds. */
const SENT_MS = 6000;

/** The pane for session `session`'s view of conversation `conversation`. */
export function ImagesPane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	switch (where.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={where.error} />;
		case "ready":
			if (where.chosen === null) return <Text className={styles.note}>{t("nowhere")}</Text>;
			return (
				<RepositoryImages
					conversation={where.key}
					key={`${session}\n${where.key}\n${where.chosen.machine}\n${where.chosen.folder}`}
					location={where.chosen}
					session={session}
				/>
			);
	}
}

/** What a load answered: not yet, its value (`stale`: an earlier one while the next loads), or its failure. */
type Loaded<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly value: T; readonly stale: boolean }
	| { readonly kind: "failed"; readonly error: string };

/** The changed images of the repository at `location`, as a queue (see the file's head). */
function RepositoryImages({
	session,
	conversation,
	location,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly location: Location;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(ImageReview, { session }, NO_READ);
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const turns = useTurnEnds(session, conversation);
	const [refreshes, setRefreshes] = useState(0);
	// Reads of the disk (Refresh, the agent's turns): the images' bytes are read again. Own changes only list again.
	const reads = turns + refreshes;
	const [changes, setChanges] = useState(0);
	const listing = useLoad(review === undefined ? undefined : `${reads}:${changes}`, (_key, ctx) =>
		review!.images({ at: location }, ctx),
	);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	const refresh = () => setRefreshes((count) => count + 1);
	if (listing.kind === "loading") return <Text className={styles.note}>{t("loading")}</Text>;
	if (listing.kind === "failed")
		return (
			<div className={styles.pane}>
				<ErrorLine text={listing.error} />
				<Button hierarchy="secondary" onClick={refresh}>
					{t("refresh")}
				</Button>
			</div>
		);
	const read = listing.value;
	if (read.kind === "none") return <Text className={styles.note}>{t("noRepository", location.folder)}</Text>;
	return (
		<Queue
			conversation={conversation}
			location={location}
			onChanged={() => setChanges((count) => count + 1)}
			onRefresh={refresh}
			read={read}
			reads={reads}
			review={hold.held.plain}
			session={session}
			stale={listing.stale}
		/>
	);
}

/** The review object's methods, as the page calls them. */
type Review = NonNullable<Extract<ReturnType<typeof useHeld<typeof ImageReview>>, { kind: "ready" }>["held"]["plain"]>;

/** A repository's queue: its head, the list and the commit, and the viewer of the picked image. */
function Queue({
	session,
	conversation,
	location,
	read,
	reads,
	review,
	stale,
	onRefresh,
	onChanged,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly location: Location;
	readonly read: Extract<ImagesRead, { kind: "repository" }>;
	readonly reads: number;
	readonly review: Review;
	readonly stale: boolean;
	readonly onRefresh: () => void;
	readonly onChanged: () => void;
}) {
	const { t } = useMessages(messages);
	const images = read.images;
	const toReview = useMemo(() => images.filter((image) => !image.accepted), [images]);
	const accepted = useMemo(() => images.filter((image) => image.accepted), [images]);
	// The queue's order: what's left to review first.
	const ordered = useMemo(() => [...toReview, ...accepted], [toReview, accepted]);
	const [picked, setPicked] = useState<string | undefined>(undefined);
	const current = ordered.find((image) => image.path === picked) ?? ordered[0];
	const action = useAction();
	const root = useRef<HTMLDivElement>(null);
	// The viewer's controls, kept across images.
	const [mode, setMode] = useState<Mode>("side");
	const [zoom, setZoom] = useState<Zoom>("fit");
	const [region, setRegion] = useState(0);
	const [jump, setJump] = useState(0);
	const [flipped, setFlipped] = useState(false);
	const [commenting, setCommenting] = useState(false);
	const [box, setBox] = useState<Rect | undefined>(undefined);
	// Whether the last comment just went to the agent: said in the form's place until it is read or the next step.
	const [sent, setSent] = useState(false);
	useEffect(() => {
		if (!sent) return;
		const timer = window.setTimeout(() => setSent(false), SENT_MS);
		return () => window.clearTimeout(timer);
	}, [sent]);
	// Kept here, not in the commit's form: a commit of the last images takes the form away.
	const [outcome, setOutcome] = useState<CommitOutcome | undefined>(undefined);
	const pair = useImagePair(review, location, current, reads);
	// A new image starts at its first change, with no box.
	// biome-ignore lint/correctness/useExhaustiveDependencies: resets when the picked image changes
	useEffect(() => {
		setRegion(0);
		setBox(undefined);
		setSent(false);
		setJump((count) => count + 1);
	}, [current?.path]);
	const pick = (image: ChangedImage | undefined) => {
		if (image !== undefined) setPicked(image.path);
		root.current?.focus({ preventScroll: true });
	};
	/** The image to review after `path` once it is done with: the next one left, else the one before, else none. */
	const after = (path: string): ChangedImage | undefined => {
		const at = toReview.findIndex((image) => image.path === path);
		if (at < 0) return undefined;
		return toReview[at + 1] ?? toReview[at - 1];
	};
	const change = async (verb: "accept" | "unstage" | "revert", image: ChangedImage) => {
		const then = verb === "unstage" ? image : (after(image.path) ?? image);
		const done = await action.run((ctx) => review[verb]({ at: location, paths: [image.path] }, ctx));
		if (done.kind !== "done") return;
		setPicked(then.path);
		onChanged();
	};
	const step = (by: number) => {
		if (current === undefined) return;
		const at = ordered.findIndex((image) => image.path === current.path);
		pick(ordered[(at + by + ordered.length) % ordered.length]);
	};
	const regions = pair.kind === "ready" ? pair.comparison.regions.length : 0;
	const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, [contenteditable='true']") !== null) return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		const act = keyAction(event.key);
		if (act === undefined) return;
		event.preventDefault();
		act();
	};
	/** What key `key` does in the pane, if anything. */
	const keyAction = (key: string): (() => void) | undefined => {
		const stepRegion = (by: number) => () => {
			setRegion((at) => (at + by + regions) % regions);
			setJump((count) => count + 1);
		};
		const mode = MODES[Number(key) - 1];
		if (mode !== undefined) return () => setMode(mode);
		switch (key) {
			case "j":
			case "ArrowDown":
				return () => step(1);
			case "k":
			case "ArrowUp":
				return () => step(-1);
			case "n":
			case "ArrowRight":
				return regions > 0 ? stepRegion(1) : undefined;
			case "p":
			case "ArrowLeft":
				return regions > 0 ? stepRegion(-1) : undefined;
			case "a":
				return current !== undefined && !current.accepted ? () => void change("accept", current) : undefined;
			case "u":
				return current?.accepted === true ? () => void change("unstage", current) : undefined;
			case "r":
				return current !== undefined ? () => void change("revert", current) : undefined;
			case "c":
				return () => setCommenting((was) => !was);
			case " ":
				return () => setFlipped((was) => !was);
			case "f":
				return () => setZoom("fit");
			case "+":
			case "=":
				return () => setZoom((was) => stepZoom(was, 1));
			case "-":
				return () => setZoom((was) => stepZoom(was, -1));
			case "Escape":
				return () => {
					setBox(undefined);
					setCommenting(false);
				};
			default:
				return undefined;
		}
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the pane's keys (see `keys`), with buttons for each
		<div className={styles.pane} data-imagediff-pane="" onKeyDown={onKey} ref={root} tabIndex={-1}>
			<div className={styles.head}>
				<span className={styles.headIcon}>
					<ImageIcon />
				</span>
				<Text className={styles.branch}>
					<span>{read.root}</span>
					{read.branch === "" ? null : <span>{read.branch}</span>}
				</Text>
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton
								aria-label={t("refresh")}
								data-imagediff-refresh=""
								disabled={stale}
								hierarchy="tertiary"
								onClick={onRefresh}
							/>
						}
					>
						<RefreshIcon />
					</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Positioner>
							<Tooltip.Popup>{t("refresh")}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			</div>
			{read.cut ? <Text className={styles.note}>{t("cut")}</Text> : null}
			<ErrorLine text={action.error} />
			{images.length === 0 ? (
				<>
					{outcome?.ok === true ? (
						<Text className={styles.committed} data-imagediff-committed="">
							{outcome.text}
						</Text>
					) : null}
					<Text className={styles.note} data-imagediff-empty="">
						{t("noImages")}
					</Text>
				</>
			) : (
				<div className={styles.split}>
					<div className={styles.navigator}>
						<ImageList current={current} images={toReview} label={t("toReview")} onPick={pick} />
						<ImageList current={current} images={accepted} label={t("accepted")} onPick={pick} />
						<CommitForm
							accepted={accepted}
							location={location}
							onCommitted={onChanged}
							onOutcome={setOutcome}
							outcome={outcome}
							review={review}
						/>
						<Text className={styles.keys}>{t("keys")}</Text>
					</div>
					<div className={styles.main}>
						{current === undefined ? null : (
							<ImageHead
								image={current}
								onAccept={() => void change("accept", current)}
								onNext={() => step(1)}
								onPrevious={() => step(-1)}
								onRevert={() => void change("revert", current)}
								onUnstage={() => void change("unstage", current)}
								pending={action.pending}
							/>
						)}
						{pair.kind === "loading" ? (
							<Text className={styles.note}>{pair.comparing ? t("comparing") : t("loading")}</Text>
						) : pair.kind === "failed" ? (
							<ErrorLine text={pair.error} />
						) : (
							<Viewer
								box={box}
								commenting={commenting}
								comparison={pair.comparison}
								flipped={flipped}
								form={
									box === undefined || current === undefined ? (
										sent ? (
											<Text className={styles.committed} data-imagediff-sent="" role="status">
												{t("sent")}
											</Text>
										) : null
									) : (
										<CommentForm
											box={box}
											conversation={conversation}
											image={current}
											onDone={() => {
												setBox(undefined);
												setCommenting(false);
												root.current?.focus({ preventScroll: true });
											}}
											onSent={() => setSent(true)}
											root={read.root}
											session={session}
											size={pair.next?.pixels ?? pair.old?.pixels}
										/>
									)
								}
								jump={jump}
								mode={mode}
								next={pair.next}
								old={pair.old}
								onBox={(picked) => {
									setBox(picked);
									setSent(false);
									setCommenting(false);
								}}
								onCommenting={setCommenting}
								onMode={setMode}
								onRegion={(at) => {
									setRegion(at);
									setJump((count) => count + 1);
								}}
								onZoom={setZoom}
								region={Math.min(region, Math.max(0, regions - 1))}
								zoom={zoom}
							/>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

/** One part of the list: its label and its images, the current one marked. */
function ImageList({
	label,
	images,
	current,
	onPick,
}: {
	readonly label: string;
	readonly images: readonly ChangedImage[];
	readonly current: ChangedImage | undefined;
	readonly onPick: (image: ChangedImage) => void;
}) {
	const { t } = useMessages(messages);
	if (images.length === 0) return null;
	return (
		<div className={styles.list}>
			<Text className={styles.listLabel}>
				{label} · {images.length}
			</Text>
			<ul className={styles.items}>
				{images.map((image) => (
					<li key={image.path}>
						<button
							aria-current={image.path === current?.path ? "true" : undefined}
							className={styles.item}
							data-imagediff-item={image.path}
							onClick={() => onPick(image)}
							title={image.path}
							type="button"
						>
							<span className={styles.itemName}>{subjectOf(image.path)}</span>
							<span className={styles.itemFile}>{fileName(image.path)}</span>
							<span className={`${styles.badge} ${styles[`badge_${image.change}`]}`}>{t(image.change)}</span>
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}

/** The picked image's name and path with its decisions: Accept or Undo accept, Revert, and steps through the queue. */
function ImageHead({
	image,
	pending,
	onAccept,
	onUnstage,
	onRevert,
	onNext,
	onPrevious,
}: {
	readonly image: ChangedImage;
	readonly pending: boolean;
	readonly onAccept: () => void;
	readonly onUnstage: () => void;
	readonly onRevert: () => void;
	readonly onNext: () => void;
	readonly onPrevious: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.imageHead}>
			<div className={styles.imageName}>
				<Text className={styles.subject}>{subjectOf(image.path)}</Text>
				<Text className={styles.path}>{image.path}</Text>
			</div>
			<div className={styles.group}>
				<IconButton aria-label={t("previous")} hierarchy="tertiary" onClick={onPrevious} title={t("previous")}>
					<span className={styles.glyph}>↑</span>
				</IconButton>
				<IconButton aria-label={t("next")} hierarchy="tertiary" onClick={onNext} title={t("next")}>
					<span className={styles.glyph}>↓</span>
				</IconButton>
				{image.accepted ? (
					<Button
						data-imagediff-unstage=""
						density="compact"
						hierarchy="secondary"
						iconStart={<UndoIcon />}
						onClick={onUnstage}
						pending={pending}
						title={t("unstageHint")}
					>
						{t("unstage")}
					</Button>
				) : (
					<Button
						data-imagediff-accept=""
						density="compact"
						hierarchy="primary"
						iconStart={<CheckIcon />}
						onClick={onAccept}
						pending={pending}
						semantic="positive"
						title={t("acceptHint")}
					>
						{t("accept")}
					</Button>
				)}
				<Button
					data-imagediff-revert=""
					density="compact"
					hierarchy="secondary"
					onClick={onRevert}
					pending={pending}
					semantic="negative"
					title={image.change === "added" ? t("revertAdded") : t("revertHint")}
				>
					{t("revert")}
				</Button>
			</div>
		</div>
	);
}

/** How the last commit ended: made (its words), or refused (the command's output). */
type CommitOutcome = { readonly ok: boolean; readonly text: string };

/** The commit of the accepted images: its message (made from their tests' names until the reader edits it) and Commit. */
function CommitForm({
	accepted,
	location,
	review,
	outcome,
	onOutcome,
	onCommitted,
}: {
	readonly accepted: readonly ChangedImage[];
	readonly location: Location;
	readonly review: Review;
	readonly outcome: CommitOutcome | undefined;
	readonly onOutcome: (outcome: CommitOutcome | undefined) => void;
	readonly onCommitted: () => void;
}) {
	const { t } = useMessages(messages);
	const suggested = useMemo(() => suggestedMessage(accepted), [accepted]);
	const [typed, setTyped] = useState<string | undefined>(undefined);
	const action = useAction();
	if (accepted.length === 0 && outcome === undefined) return null;
	const message = typed ?? suggested;
	const commit = async () => {
		onOutcome(undefined);
		const paths = accepted.map((image) => image.path);
		const done = await action.run((ctx) => review.commit({ at: location, paths, message: message.trim() }, ctx));
		if (done.kind !== "done") return;
		if (done.value.kind === "committed") {
			onOutcome({ ok: true, text: t("committed", done.value.short) });
			setTyped(undefined);
			onCommitted();
		} else onOutcome({ ok: false, text: done.value.output });
	};
	return (
		<div className={styles.commit} data-imagediff-commit="">
			{accepted.length === 0 ? null : (
				<>
					<TextArea
						aria-label={t("commitMessage")}
						onValueChange={(value) => setTyped(String(value))}
						rows={2}
						value={message}
					/>
					<Button
						data-imagediff-commit-button=""
						density="compact"
						disabled={message.trim() === ""}
						hierarchy="primary"
						onClick={() => void commit()}
						pending={action.pending}
					>
						{t("commitCount", accepted.length)}
					</Button>
					{action.pending ? <Text className={styles.note}>{t("commitRunning")}</Text> : null}
				</>
			)}
			<ErrorLine text={action.error} />
			{outcome === undefined ? null : outcome.ok ? (
				<Text className={styles.committed}>{outcome.text}</Text>
			) : (
				<div>
					<Text className={styles.warning}>{t("commitRefused")}</Text>
					<pre className={styles.output}>{outcome.text}</pre>
				</div>
			)}
		</div>
	);
}

/** The message a commit of `accepted` starts with: `update arwag, sentry snapshots`. */
export function suggestedMessage(accepted: readonly ChangedImage[]): string {
	const subjects = [...new Set(accepted.map((image) => subjectOf(image.path)))];
	if (subjects.length === 0) return "";
	const listed =
		subjects.length > 6 ? `${subjects.slice(0, 6).join(", ")} and ${subjects.length - 6} more` : subjects.join(", ");
	return `update ${listed} snapshot${accepted.length === 1 ? "" : "s"}`;
}

/** The comment on a box of an image: what the reader says, sent to the session's agent as their own message. */
function CommentForm({
	session,
	conversation,
	root,
	image,
	box,
	size,
	onDone,
	onSent,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly root: string;
	readonly image: ChangedImage;
	readonly box: Rect;
	readonly size: { readonly width: number; readonly height: number } | undefined;
	/** The form is done with, sent or not. */
	readonly onDone: () => void;
	/** The comment reached the agent. */
	readonly onSent: () => void;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const sender = feed.kind === "ready" ? feed.held.can.send : undefined;
	const [text, setText] = useState("");
	const action = useAction();
	const send = async () => {
		if (sender === undefined) return;
		const said = commentText({ root, image, box, size, text: text.trim() });
		const done = await action.run((ctx: Context) =>
			sender.submit({ parts: [said], whenBusy: "followUp", requestId: uuidv7() }, ctx),
		);
		if (done.kind !== "done") return;
		onSent();
		onDone();
	};
	return (
		<div className={styles.commentForm} data-imagediff-comment-form="">
			<Text className={styles.fact}>
				{subjectOf(image.path)} · x {box.x}, y {box.y}, {box.width} × {box.height}
			</Text>
			<TextArea
				aria-label={t("comment")}
				autoFocus
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send();
					if (event.key === "Escape") onDone();
				}}
				onValueChange={(value) => setText(String(value))}
				placeholder={t("commentPlaceholder")}
				rows={3}
				value={text}
			/>
			<div className={styles.group}>
				<Button
					data-imagediff-send=""
					density="compact"
					disabled={text.trim() === "" || sender === undefined}
					hierarchy="primary"
					onClick={() => void send()}
					pending={action.pending}
				>
					{t("send")}
				</Button>
				<Button density="compact" hierarchy="tertiary" onClick={onDone}>
					{t("cancel")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What the agent reads of a comment: where it is (the repository, the file, the box in pixels of the new image) and what the reader says. */
export function commentText({
	root,
	image,
	box,
	size,
	text,
}: {
	readonly root: string;
	readonly image: ChangedImage;
	readonly box: Rect;
	readonly size: { readonly width: number; readonly height: number } | undefined;
	readonly text: string;
}): string {
	const of = size === undefined ? "" : ` of ${size.width} × ${size.height}`;
	return [
		`Image diff comment on \`${image.path}\` (${image.change}, ${image.accepted ? "accepted" : "not accepted yet"}) in the repository \`${root}\`.`,
		`The box is x ${box.x}, y ${box.y}, ${box.width} × ${box.height} pixels${of} of the working copy's image; the last commit's is \`git show HEAD:${image.path}\`.`,
		"",
		text,
	].join("\n");
}

/** The picked image's two sides, decoded and compared; none while loading. */
type Pair =
	| { readonly kind: "loading"; readonly comparing: boolean }
	| { readonly kind: "failed"; readonly error: string }
	| {
			readonly kind: "ready";
			readonly old: Decoded | null;
			readonly next: Decoded | null;
			readonly comparison: Comparison;
	  };

/** Decoded sides kept for going back and forth, the oldest dropped past this many. */
const KEPT = 6;

/**
 * Image `image`'s two sides read (at reads `reads`), decoded and compared; the last few kept, so stepping back and
 * forth is quick.
 */
function useImagePair(review: Review, location: Location, image: ChangedImage | undefined, reads: number): Pair {
	const action = useAction();
	const cache = useRef(new Map<string, Promise<Exclude<Pair, { kind: "loading" }>>>());
	const [pair, setPair] = useState<Pair>({ kind: "loading", comparing: false });
	const load = useEffectEvent((key: string, picked: ChangedImage): Promise<Exclude<Pair, { kind: "loading" }>> => {
		const kept = cache.current.get(key);
		if (kept !== undefined) return kept;
		const side = async (which: "old" | "new"): Promise<Decoded | null> => {
			if (which === "old" && picked.change === "added") return null;
			if (which === "new" && picked.change === "deleted") return null;
			const answer = await action.overlap((ctx) =>
				review.image({ at: location, path: picked.path, previous: picked.previous, side: which }, ctx),
			);
			if (answer.kind === "failed") throw new Error(answer.error);
			const bytes: ImageBytes = answer.value;
			return bytes === null ? null : decode(bytes.bytes, bytes.type);
		};
		const made = (async (): Promise<Exclude<Pair, { kind: "loading" }>> => {
			try {
				const [old, next] = await Promise.all([side("old"), side("new")]);
				// A frame for "Comparing…" before the work.
				await new Promise((resolve) => setTimeout(resolve, 0));
				const oldPixels = old?.pixels ?? emptyPixels(next?.pixels.width ?? 0, 0);
				const newPixels = next?.pixels ?? emptyPixels(old?.pixels.width ?? 0, 0);
				return { kind: "ready", old, next, comparison: compare(oldPixels, newPixels) };
			} catch (error) {
				return { kind: "failed", error: error instanceof Error ? error.message : String(error) };
			}
		})();
		cache.current.set(key, made);
		while (cache.current.size > KEPT) {
			const [oldest] = cache.current.keys();
			if (oldest === undefined) break;
			const dropped = cache.current.get(oldest);
			cache.current.delete(oldest);
			void dropped?.then((gone) => {
				if (gone.kind === "ready") {
					release(gone.old);
					release(gone.next);
				}
			});
		}
		return made;
	});
	const key = image === undefined ? undefined : `${reads}\n${image.path}\n${image.change}\n${image.previous ?? ""}`;
	useEffect(() => {
		if (key === undefined || image === undefined) return;
		let gone = false;
		setPair({ kind: "loading", comparing: false });
		void load(key, image).then((answer) => {
			if (!gone) setPair(answer);
		});
		return () => {
			gone = true;
		};
	}, [key, image]);
	useEffect(() => {
		const kept = cache.current;
		return () => {
			for (const each of kept.values())
				void each.then((gone) => {
					if (gone.kind === "ready") {
						release(gone.old);
						release(gone.next);
					}
				});
			kept.clear();
		};
	}, []);
	return pair;
}

/**
 * What `load` answers for `key` (`undefined`: nothing to ask): asked again when the key changes, the answer for an
 * earlier key kept as `stale` meanwhile.
 */
function useLoad<T>(key: string | undefined, load: (key: string, ctx: Context) => Promise<T>): Loaded<T> {
	const action = useAction();
	const [answer, setAnswer] = useState<{ readonly key: string; readonly loaded: Loaded<T> }>();
	const ask = useEffectEvent((request: string) => action.overlap((ctx) => load(request, ctx)));
	useEffect(() => {
		if (key === undefined) return;
		let gone = false;
		void ask(key).then((result) => {
			if (gone) return;
			setAnswer({
				key,
				loaded:
					result.kind === "done"
						? { kind: "ready", value: result.value, stale: false }
						: { kind: "failed", error: result.error },
			});
		});
		return () => {
			gone = true;
		};
	}, [key]);
	return useMemo((): Loaded<T> => {
		if (answer === undefined || key === undefined) return { kind: "loading" };
		if (answer.key === key) return answer.loaded;
		return answer.loaded.kind === "ready" ? { ...answer.loaded, stale: true } : { kind: "loading" };
	}, [answer, key]);
}

/** What the turn count reads of the session's agent thing: its conversations and their runs. */
const CONVERSATIONS = ["conversations"] as const;

/** How many turns of `session`'s conversation `conversation` ended since the caller mounted. */
function useTurnEnds(session: SessionId, conversation: ConversationKey): number {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const [ends, setEnds] = useState(0);
	const was = useRef(busy);
	useEffect(() => {
		if (was.current && !busy) setEnds((count) => count + 1);
		was.current = busy;
	}, [busy]);
	return ends;
}

/** A zoom one step in or out (`by`) from `zoom`; fitted counts as 1. */
function stepZoom(zoom: Zoom, by: number): Zoom {
	const steps = [0.125, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8];
	const now = zoom === "fit" ? 1 : zoom;
	if (by > 0) return steps.find((each) => each > now + 1e-6) ?? now;
	return [...steps].reverse().find((each) => each < now - 1e-6) ?? now;
}

/** A path's last part. */
function fileName(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1);
}
