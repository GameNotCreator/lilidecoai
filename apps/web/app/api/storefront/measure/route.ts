import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { isSameOriginRequest } from "@/lib/server/request-origin";
import { storefrontAnalyticsDestination } from "@/lib/server/storefront-measurement-config";
import {
  readMeasurementBatch,
  readMeasurementChoice,
  type MeasurementBatch,
} from "@/lib/storefront-measurement";

function response(status: number) {
  return new Response(null, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export async function POST(request: Request) {
  const destination = storefrontAnalyticsDestination();
  if (!destination) return response(404);
  if (
    !isSameOriginRequest(request) ||
    readMeasurementChoice(request.headers.get("cookie") ?? "")?.[0] !== "1"
  )
    return response(403);

  const result = await readMeasurementBatch(request);
  if ("status" in result) return response(result.status);

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${destination.token}`,
  };
  const ip =
    process.env.VERCEL === "1"
      ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
  const rateKey =
    ip && isIP(ip)
      ? createHmac("sha256", destination.token).update(ip).digest("hex")
      : result.batch.visitId;

  try {
    const signal = AbortSignal.timeout(2500);
    const send = (batch: MeasurementBatch) =>
      fetch(destination.url, {
        method: "POST",
        headers: { ...headers, "X-Storefront-Rate-Key": rateKey },
        body: JSON.stringify(batch),
        cache: "no-store",
        redirect: "error",
        signal,
      });
    let upstream = await send(result.batch);
    if (upstream.status === 400) {
      // Older Workers reject the entire batch before writing any events.
      const events = result.batch.events.filter(({ name }) => name !== "visualizer_opened");
      if (events.length < result.batch.events.length) {
        if (!events.length) return response(204);
        upstream = await send({ ...result.batch, events });
      }
    }
    return response(upstream.ok ? 204 : upstream.status === 429 ? 429 : 503);
  } catch {
    return response(503);
  }
}
