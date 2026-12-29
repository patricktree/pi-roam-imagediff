# Changelog

## [0.1.1]

### Added

- "Sent to the agent." shows for a few seconds after a comment is sent.

### Fixed

- The box of a change that reaches an image's edge is no longer cut off.
- The confirmation of a commit stays when it was the last changed images, and the current change no longer dims the rest of the image.

## [0.1.0]

### Added

- The Image changes pane: a session repository's changed images as a queue, compared side by side, by swipe, onion skin, blink or diff mask.
- Row-aligned comparison (patience diff over row hashes), so content that only moved in a tall screenshot counts as unchanged.
- Accept, Undo accept and Revert per image, a commit of the accepted images, and comments on a box of an image sent to the session's agent.
