import { createFileRoute } from "@tanstack/react-router";
import { generateDailyDeliveryRouteReports } from "../../../lib/daily-route-report.server.js";

export const Route = createFileRoute("/api/cron/daily-delivery-routes")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret) return new Response("CRON_SECRET is not configured.", { status: 503 });
        if (request.headers.get("authorization") !== "Bearer " + secret) {
          return new Response("Unauthorized", { status: 401 });
        }
        try {
          const result = await generateDailyDeliveryRouteReports();
          return new Response(JSON.stringify(result), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
          });
        } catch (error) {
          console.error("Daily delivery route report failed.", error);
          return new Response("Daily route report generation failed.", { status: 500 });
        }
      },
    },
  },
});
