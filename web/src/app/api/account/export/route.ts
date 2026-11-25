import { exportAccount } from "@/lib/server/accounts/admin";
import { userHandler } from "@/lib/server/accounts/http";

/** Everything the server keeps about the signed-in account, as a JSON download. */
export const GET = userHandler(async ({ user }) =>
  new Response(JSON.stringify(await exportAccount(user.id), null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="neuralgtr-account.json"`,
      "Cache-Control": "no-store",
    },
  }),
);
