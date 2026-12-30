import { FEED_BEFORE } from "@/lib/changelog/native-feed";
import { answerAppFeed } from "@/lib/server/app-feed";

/** GET /updates/native/latest.json: the same for copies of 0.7.0, which were built with this address. */
export const GET = () => answerAppFeed(FEED_BEFORE);
