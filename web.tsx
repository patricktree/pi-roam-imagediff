// The image review on the page: the Image changes pane as a side entry of a session view (`SessionParts`), offered in
// each session area's "+" menu, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ImageIcon, plugin } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { ImagesPane } from "./pane.tsx";

/** The pane's token: a side entry with no piece of the address of its own. */
const ImagesPaneToken = plugin("patricktree.imagediff").sidePart<undefined>("images");

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: ImagesPaneToken,
			title: messages.message("title"),
			icon: ImageIcon,
			component: ImagesPane,
			// Drawing it again reads the repository and every image anew: kept mounted while another view shows.
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});
