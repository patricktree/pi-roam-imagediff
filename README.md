# Image diff

Review changed images in a session's git repository: side by side, swipe, onion skin, blink and a diff mask, with jumps to the regions that changed. Accept or revert each image, commit at the end, and comment on a region to the session's agent.

Made for visual regression snapshots (Playwright's `toHaveScreenshot`, after `--update-snapshots`), and works for any image in a git working copy.

## For people

Open **Image changes** from the `+` menu of a session's area. The pane shows the changed images of the git repository the session's conversation works in: the last commit's image (`HEAD`) against the working copy's.

- **The queue**: on the left, the images to review, then the accepted ones, each under its test's name (`snapshots/arwag.spec.js/…png` reads `arwag`). Accept, Undo accept and Revert move on to the next image to review.
- **Accept** stages the image (`git add`). **Undo accept** unstages it. **Revert** restores the last commit's image (`git restore --source=HEAD`); an image that is new since then is removed from the disk.
- **Commit** commits the accepted images alone (`git commit --only`), with a message made from their tests' names that you can edit. The repository's hooks run, and a refusal shows their output.
- **Comment** (or **Comment on this change**): drag a box on the new image, write what the agent should do ("mask this counter", "the selector broke"), and **Send to agent**. It goes to the session's agent as your own message, naming the file and the box in pixels.
- The pane reads the repository as it opens, on Refresh, after each of its own changes and at each end of the agent's turn.

### How it compares

Rows are compared the way a text diff compares lines. Every row of both images is hashed, the rows that occur once in each image anchor the alignment (patience diff), and the stretches between them are aligned by Myers' algorithm. So content inserted into a tall full-page screenshot reads as one insertion, and everything below it that only moved counts as unchanged. Inside a changed stretch, rows are paired and compared pixel by pixel. Every difference counts: there's no tolerance and no anti-aliasing allowance.

Each change is a region: **changed** (orange), **inserted** (green, rows only the new image has) or **removed** (red, rows only the old one had; a dashed line on the new image where they were).

| Mode | Shows |
| --- | --- |
| Side by side | both images, scrolled together through the alignment, so moved content stays level |
| Swipe | the new image over the old one, cut at a line you drag |
| Onion skin | the new image over the old one, at an opacity you choose |
| Blink | old and new in turn, twice a second |
| Diff | the new image dimmed, every changed pixel in magenta |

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
| space | show the other image (blink: pause) |
| `c` | comment mode: drag a box |
| `f`, `+`, `-` | fit, zoom in, zoom out |
| Escape | drop the box |

## Rules

- Present in the session: who may open the review (a person or an agent with a row there).
- Reading needs Read on the session's machine, inside the session's folders. Accepting, reverting and committing need Use (an agent: Work).
- Git runs on the session's machine with no optional locks, no prompts, no pager and no fsmonitor while it reads; the commit runs the repository's hooks, for at most 15 minutes.
- An image side is at most 32 MB. Images are decoded in the page with no color conversion, so equal files compare equal.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

`npm test` runs the comparison's and the status parser's tests. `pi-roam plugin check` in `npm run check` needs Node 26.15.1 or newer, as Pi Roam does.
