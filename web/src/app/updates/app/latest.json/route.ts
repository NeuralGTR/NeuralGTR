import { APP_FEED } from "@/lib/changelog/native-feed";
import { answerAppFeed } from "@/lib/server/app-feed";

/** GET /updates/app/latest.json: the desktop app's update feed. */
export const GET = () => answerAppFeed(APP_FEED);
