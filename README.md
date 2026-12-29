# Image diff

Review changed images in a session's git repository: side by side, swipe, onion skin, blink and a diff mask, with jumps to the regions that changed. Accept or revert each image, commit at the end, and comment on a region to the session's agent.

Made for visual regression snapshots (Playwright's `toHaveScreenshot`, after `--update-snapshots`), and works for any image in a git working copy.

![A checkout gains a card. A pixel diff flags everything below it, the plugin flags one row. The change is accepted, then a box is drawn on it and a comment is sent to the agent.](docs/media/promo.gif)

## Install

```sh
pi-roam plugin install git:github.com/patricktree/pi-roam-imagediff
```

Or open the Plugins page in Pi Roam, choose **Add plugin** and enter `git:github.com/patricktree/pi-roam-imagediff`. It needs Pi Roam 1.12 or newer.

To update it later, run `pi-roam plugin update git:github.com/patricktree/pi-roam-imagediff`.

## For people

Open **Image changes** from the `+` menu of a session's area. The pane shows the changed images of the git repository the session's conversation works in: the last commit's image (`HEAD`) against the working copy's.

- **The queue**: on the left, the images to review, then the accepted ones, each under its test's name (`snapshots/arwag.spec.js/…png` reads `arwag`). Accept, Undo accept and Revert move on to the next image to review.
- **Accept** stages the image (`git add`). **Undo accept** unstages it. **Revert** restores the last commit's image (`git restore --source=HEAD`); an image that is new since then is removed from the disk.
- **Commit** commits the accepted images alone (`git commit --only`), with a message made from their tests' names that you can edit. The repository's hooks run, and a refusal shows their output.
- **Comment** (or **Comment on this change**): drag a box on the new image, write what the agent should do ("mask this counter", "the selector broke"), and **Send to agent**. It goes to the session's agent as your own message, naming the file and the box in pixels. The pane says so once it is sent.
- The pane reads the repository as it opens, on Refresh, after each of its own changes and at each end of the agent's turn.

Accept images and commit them:

![Three images are accepted one after the other, then committed](docs/media/accept-and-commit.gif)

Comment on a part of an image:

![A box is dragged around a price, a comment is typed and sent to the agent](docs/media/comment-to-agent.gif)

### How it compares

Rows are compared the way a text diff compares lines. Every row of both images is hashed, the rows that occur once in each image anchor the alignment (patience diff), and the stretches between them are aligned by Myers' algorithm. So content inserted into a tall full-page screenshot reads as one insertion, and everything below it that only moved counts as unchanged. Inside a changed stretch, rows are paired and compared pixel by pixel. Every difference counts: there's no tolerance and no anti-aliasing allowance.

Each change is a region: **changed** (orange), **inserted** (green, rows only the new image has) or **removed** (red, rows only the old one had; a dashed line on the new image where they were).

![Two versions of a page side by side: the one inserted card is boxed in green, the cards below it only moved and aren't marked](docs/media/side-by-side.png)

Step through the changes with `n` and `p`:

![Stepping from a removed job to an inserted one](docs/media/step-through-changes.gif)

The five modes on the same image:

![Side by side, swipe, onion skin, blink and diff, one after the other](docs/media/compare-modes.gif)

| Mode | Shows |
| --- | --- |
| Side by side | both images, scrolled together through the alignment, so moved content stays level |
| Swipe | the new image over the old one, cut at a line you drag |
| Onion skin | the new image over the old one, at an opacity you choose |
| Blink | old and new in turn, twice a second |
| Diff | the new image dimmed, every changed pixel in magenta |

Even a small change stands out in Diff:

![The diff mode: the page is dimmed, the changed price is magenta](docs/media/diff-mask.png)

The strip beside the images marks every change along the whole height. A click scrolls there, and Previous and Next step through the changes one by one.

### Keys

With the pane focused:

| Key | Does |
| --- | --- |
| `j` / `k` | next / previous image |
| `n` / `p` | next / previous change |
| `a` | accept |
| `u` | undo accept |
| `r` | revert |
| `1` to `5` | side by side, swipe, onion skin, blink, diff |
| space | swipe, onion skin, blink: hold the last commit's image, press again to go back |
| `c` | comment mode: drag a box |
| `f`, `+`, `-` | fit, zoom in, zoom out |
| Escape | drop the box |

## Access and limits

### Who can do what

| To do this | You need |
| --- | --- |
| Open the pane | to be a member of the session |
| Look at images | **Read** on the session's machine; the repository must be inside the session's folders |
| Look at images in any repository on the machine | **Use** on the machine |
| Accept, undo accept, revert or commit | **Use** on the machine |

An agent needs **Work** on the machine, both to look and to change.

### How git runs

- **Looking at images** never asks for a password, never blocks another git command, and doesn't start the repository's fsmonitor. Git can still run clean filters set in its configuration, so open the pane only on repositories you trust.
- **Committing** works like `git commit` in a terminal: the repository's hooks run, and can refuse the commit. It stops after 15 minutes.

### Limits

- Each version of an image can be at most 32 MB.
- Colors are compared exactly as stored in the file. Color profiles are ignored, so a change in the profile alone doesn't show.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

`npm test` runs the comparison's and the status parser's tests. `pi-roam plugin check` in `npm run check` needs Node 26.15.1 or newer, as Pi Roam does.
