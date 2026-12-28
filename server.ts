// The image review on the server: `ImageReview { session }`, read and changed through git on the session's machine.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveImageReview } from "./review-object.ts";

export default defineFacet((host) => {
	serveImageReview(host);
});
