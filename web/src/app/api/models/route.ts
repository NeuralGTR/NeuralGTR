import { MODEL_API_URL } from "@/lib/server/config";

export async function GET() {
  try {
    const res = await fetch(`${MODEL_API_URL}/v1/models`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    return Response.json(await res.json());
  } catch {
    return Response.json({ object: "list", data: [], error: `Model server unreachable at ${MODEL_API_URL}` }, { status: 502 });
  }
}
