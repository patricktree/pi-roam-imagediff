// Git on a machine, as the image review runs it: the program itself, in a repository whose configuration is
// untrusted while it reads. Reads run with no optional locks, no prompts, no pager, no system configuration, no
// fsmonitor and literal pathspecs; a commit runs the repository's hooks, as a person committing there would. A blob's
// bytes go through a temporary file, as a command's output reaches the server only as text.

import { appendedPath, type Context, invalid, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";

/** What a git command answered: its exit code, its stdout (cut at the bound: `cut`), its stderr's start. */
export type GitOutput = {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly cut: boolean;
};

/** How long a read may run, in seconds (the unit of `exec`'s `timeout`). */
const READ_TIMEOUT_SECONDS = 30;

/** The stderr a failure's words keep. */
const STDERR_MAX = 16 * 1024;

/** The environment every command runs with: nothing waits on a person, nothing reads the system's configuration. */
const GIT_ENV: Record<string, string> = {
	GIT_OPTIONAL_LOCKS: "0",
	GIT_TERMINAL_PROMPT: "0",
	GIT_PAGER: "cat",
	LC_ALL: "C",
};

/** The options every command runs with (see the file's head). */
const HARDENED = [
	"--no-optional-locks",
	"--literal-pathspecs",
	"-c",
	"core.fsmonitor=false",
	"-c",
	"core.quotepath=off",
	"-c",
	"core.pager=cat",
	"-c",
	"color.ui=false",
];

/** A repository's git: its commands run in `cwd`. */
export class Git {
	readonly #env: ExecutionEnv;
	readonly #cwd: string;

	constructor(env: ExecutionEnv, cwd: string) {
		this.#env = env;
		this.#cwd = cwd;
	}

	/** Runs `git <args>`, its stdout kept to `limit` characters. */
	async run(
		args: readonly string[],
		limit: number,
		context: Context,
		timeout = READ_TIMEOUT_SECONDS,
	): Promise<GitOutput> {
		return capture(this.#env, this.#cwd, ["git", ...HARDENED, ...args], limit, timeout, context);
	}

	/** As `run`, refused in the command's words unless it exits 0. */
	async must(args: readonly string[], limit: number, context: Context): Promise<GitOutput> {
		const out = await this.run(args, limit, context);
		if (out.exitCode !== 0) throw failed(args, out.stderr);
		return out;
	}

	/** The bytes of blob `spec` (`HEAD:<path>`), or none where it names none. */
	async blob(spec: string, context: Context): Promise<Uint8Array | undefined> {
		const exists = await this.run(["cat-file", "-e", spec], 1024, context);
		if (exists.exitCode !== 0) return undefined;
		const folder = await this.#env.createTempDir("imagediff-", context);
		if (!folder.ok) throw invalid("args", `image review: ${folder.error.message}`);
		const file = appendedPath(folder.value, "blob");
		if (file === undefined) throw invalid("args", "image review: no temporary file");
		try {
			// The shell only redirects: git gets its arguments as given, never read by the shell.
			const out = await capture(
				this.#env,
				this.#cwd,
				[
					"/bin/sh",
					"-c",
					'out=$1; shift; exec git "$@" > "$out"',
					"sh",
					file,
					...HARDENED,
					"cat-file",
					"blob",
					spec,
				],
				1024,
				READ_TIMEOUT_SECONDS,
				context,
			);
			if (out.exitCode !== 0) throw failed(["cat-file"], out.stderr);
			const bytes = await this.#env.readBinaryFile(file, context);
			if (!bytes.ok) throw invalid("args", `image review: ${bytes.error.message}`);
			return bytes.value;
		} finally {
			await this.#env.remove(folder.value, { recursive: true, force: true }, context);
		}
	}

	/**
	 * Commits `paths` alone (`--only`) with `message`, the hooks run: what was made, or the command's words where it
	 * (or a hook) refused.
	 */
	async commit(
		paths: readonly string[],
		message: string,
		timeout: number,
		context: Context,
	): Promise<{ readonly ok: true } | { readonly ok: false; readonly output: string }> {
		let output = "";
		const run = withCancel(context);
		const result = await this.#env.exec(
			["git", "commit", "--only", "--quiet", "-m", message, "--", ...paths],
			{
				cwd: this.#cwd,
				timeout,
				env: { GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" },
				onOutput: (text) => {
					// A hook can write a lot: the end says why it refused.
					output = (output + text).slice(-STDERR_MAX);
				},
			},
			run.context,
		);
		if (!result.ok) {
			context.abortSignal?.throwIfAborted();
			return {
				ok: false,
				output: result.error.code === "timeout" ? `${output}\n(timed out)` : result.error.message,
			};
		}
		return result.value.exitCode === 0 ? { ok: true } : { ok: false, output };
	}
}

/** Runs `argv` in `cwd`, its stdout kept to `limit` characters. */
async function capture(
	env: ExecutionEnv,
	cwd: string,
	argv: readonly string[],
	limit: number,
	timeout: number,
	context: Context,
): Promise<GitOutput> {
	const run = withCancel(context);
	let stdout = "";
	let stderr = "";
	let cut = false;
	const result = await env.exec(
		argv,
		{
			cwd,
			timeout,
			env: GIT_ENV,
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += text;
					return;
				}
				if (cut) return;
				stdout += text;
				if (stdout.length > limit) {
					stdout = stdout.slice(0, limit);
					cut = true;
					run.cancel(new Error("git: output bound reached"));
				}
			},
		},
		run.context,
	);
	if (result.ok) return { exitCode: result.value.exitCode, stdout, stderr: stderr.slice(0, STDERR_MAX), cut };
	if (cut) return { exitCode: 0, stdout, stderr: "", cut };
	context.abortSignal?.throwIfAborted();
	const words =
		result.error.code === "timeout"
			? "it took too long"
			: result.error.code === "spawn_error"
				? "git is not installed on this machine"
				: result.error.message;
	throw invalid("args", `git: ${words}`, { message: messages.message("gitFailed", words) });
}

/** The refusal of a command that failed: its first line of stderr. */
function failed(args: readonly string[], stderr: string) {
	const words = stderr.trim().split("\n")[0] ?? "";
	return invalid("args", `git ${args[0] ?? ""}: ${words}`, { message: messages.message("gitFailed", words) });
}
