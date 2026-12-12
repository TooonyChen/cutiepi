/**
 * cutiepi's look for the shadcn-nsh components: shadcn's flat surfaces, with the colors
 * read from the app's own theme/theme.json (the Beautiful UI tokens). The app never calls
 * selectTheme, so this spec only decides geometry, surfaces and states; every color comes
 * from theme.json. In that file `accent` is the brand blue, not shadcn's quiet hover fill,
 * so rows highlight with `secondary` instead.
 */
import { defineTheme } from "../lib/ui/schema";
import { shadcn } from "./shadcn";

export const cutiepi = defineTheme({
  id: "cutiepi",
  label: "cutiepi",
  extends: shadcn.spec,
  controls: {
    list: { item: { highlight: "secondary", hover: "secondary" } },
  },
});
