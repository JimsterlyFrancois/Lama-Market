import { createHash } from "node:crypto";
import { getDb } from "./db.server.js";
import { storeWeeklyRouteReport } from "./storage.server.js";

const TIME_ZONE = "America/Port-au-Prince";

function localDateTime(value) {
  return new Intl.DateTimeFormat("fr-HT", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value));
}

function localDateKey(value) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return fields.year + "-" + fields.month + "-" + fields.day;
}

function cleanPdfText(value) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").slice(0, 1200);
}

async function renderRoutePdf({ periodStart, periodEnd, points, events }) {
  const imported = await import("pdfkit");
  const PDFDocument = imported.default || imported;
  const document = new PDFDocument({
    size: "A4",
    margin: 42,
    info: {
      Title: "Rapport hebdomadaire des parcours GPS - Lama Market",
      Author: "Lama Market",
      Subject: "Historique horodaté des positions GPS des livraisons",
      Creator: "Lama Market - Rapport automatisé",
    },
  });
  const chunks = [];
  const pdf = new Promise((resolve, reject) => {
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });

  const grouped = new Map();
  for (const point of points) {
    if (!grouped.has(point.delivery_id)) grouped.set(point.delivery_id, []);
    grouped.get(point.delivery_id).push(point);
  }
  const eventGroups = new Map();
  for (const event of events) {
    if (!eventGroups.has(event.delivery_id)) eventGroups.set(event.delivery_id, []);
    eventGroups.get(event.delivery_id).push(event);
  }

  const addSection = (title) => {
    if (document.y > document.page.height - document.page.margins.bottom - 70) document.addPage();
    document.moveDown(0.65);
    document.font("Helvetica-Bold").fontSize(12).fillColor("#171717").text(cleanPdfText(title));
    document.moveDown(0.25);
    document.font("Helvetica").fontSize(9).fillColor("#252525");
  };

  document.font("Helvetica-Bold").fontSize(21).fillColor("#171717").text("LAMA MARKET");
  document.moveDown(0.4);
  document.fontSize(15).text("Rapport hebdomadaire des parcours GPS");
  document.moveDown(0.35);
  document.font("Helvetica").fontSize(10).fillColor("#333333")
    .text("Période : " + localDateTime(periodStart) + " - " + localDateTime(periodEnd) + " (heure d'Haïti)");
  document.text("Généré le : " + localDateTime(new Date()));
  document.moveDown(0.7);
  document.font("Helvetica-Bold").fontSize(10).text("Synthèse");
  document.font("Helvetica").fontSize(9)
    .text("Livraisons avec au moins un point GPS : " + grouped.size)
    .text("Points GPS enregistrés : " + points.length)
    .text("Événements de livraison associés : " + events.length);
  document.moveDown(0.7);
  document.fontSize(8).fillColor("#444444")
    .text("Méthode : les points sont enregistrés par le serveur à la réception des positions du téléphone du livreur. Leur fréquence dépend de l'autorisation GPS, de l'activité de l'application et de la connexion réseau. Une interruption peut laisser un intervalle sans point enregistré. Ce rapport ne prétend pas reconstituer les déplacements sur ces intervalles.");
  document.moveDown(0.4);
  document.text("Intégrité : chaque point contient une empreinte SHA-256 liée à l'empreinte précédente. Calcul : SHA-256(empreinte précédente ou LAMA-MARKET-ROUTE-V1 + saut de ligne + JSON exact des données affichées). Les écritures historiques sont protégées par une règle append-only en base. Cette chaîne rend les modifications détectables, mais ne constitue pas à elle seule une certification ou une garantie d'admissibilité judiciaire.");
  document.moveDown(0.6);

  if (!grouped.size) {
    addSection("Aucun parcours GPS enregistré sur cette période");
  }

  let index = 0;
  for (const [deliveryId, routePoints] of grouped) {
    index += 1;
    const first = routePoints[0];
    const last = routePoints[routePoints.length - 1];
    addSection("Parcours " + index + " - Commande " + cleanPdfText(first.order_number));
    document.font("Helvetica").fontSize(9)
      .text("Livreur : " + cleanPdfText(first.courier_name))
      .text("Identifiant de livraison : " + deliveryId)
      .text("Identifiant du livreur : " + first.courier_id)
      .text("Statut actuel : " + cleanPdfText(first.delivery_status))
      .text("Points enregistrés : " + routePoints.length)
      .text("Premier point : " + localDateTime(first.recorded_at) + " (heure d'Haïti)")
      .text("Dernier point : " + localDateTime(last.recorded_at) + " (heure d'Haïti)");
    document.moveDown(0.3);

    if (document.y + 175 > document.page.height - document.page.margins.bottom) document.addPage();
    document.font("Helvetica-Bold").fontSize(8).fillColor("#171717").text("Trace schématique du parcours");
    const mapLeft = 42;
    const mapTop = document.y + 5;
    const mapWidth = 510;
    const mapHeight = 118;
    const mapPadding = 12;
    const latitudes = routePoints.map((point) => Number(point.latitude));
    const longitudes = routePoints.map((point) => Number(point.longitude));
    const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
    const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
    const latSpan = Math.max(maxLat - minLat, 0.00001);
    const lonSpan = Math.max(maxLon - minLon, 0.00001);
    const plotted = routePoints.map((point) => ({
      x: mapLeft + mapPadding + ((Number(point.longitude) - minLon) / lonSpan) * (mapWidth - mapPadding * 2),
      y: mapTop + mapPadding + ((maxLat - Number(point.latitude)) / latSpan) * (mapHeight - mapPadding * 2),
    }));
    document.save();
    document.lineWidth(0.7).strokeColor("#c7c7c7").rect(mapLeft, mapTop, mapWidth, mapHeight).stroke();
    if (plotted.length > 1) {
      document.lineWidth(2).strokeColor("#176b45").moveTo(plotted[0].x, plotted[0].y);
      for (const coordinate of plotted.slice(1)) document.lineTo(coordinate.x, coordinate.y);
      document.stroke();
    }
    if (plotted.length) {
      document.fillColor("#176b45").circle(plotted[0].x, plotted[0].y, 3.5).fill();
      document.fillColor("#b42318").circle(plotted[plotted.length - 1].x, plotted[plotted.length - 1].y, 3.5).fill();
    }
    document.restore();
    document.y = mapTop + mapHeight + 12;
    document.font("Helvetica").fontSize(7).fillColor("#555555")
      .text("Départ : vert | Dernière position : rouge | Schéma relatif, non cartographique.");
    document.moveDown(0.3);

    for (let i = 0; i < routePoints.length; i += 1) {
      const point = routePoints[i];
      const requiredHeight = 75;
      if (document.y + requiredHeight > document.page.height - document.page.margins.bottom) document.addPage();
      document.font("Helvetica-Bold").fontSize(8).fillColor("#171717")
        .text("Point " + (i + 1) + " - " + localDateTime(point.recorded_at) + " (heure d'Haïti)");
      const canonical = JSON.stringify({
        deliveryId: point.delivery_id,
        courierId: point.courier_id,
        recordedAt: new Date(point.recorded_at).toISOString(),
        latitude: Number(point.latitude),
        longitude: Number(point.longitude),
        accuracy: point.accuracy_m == null ? null : Number(point.accuracy_m),
        heading: point.heading_deg == null ? null : Number(point.heading_deg),
        speed: point.speed_mps == null ? null : Number(point.speed_mps),
      });
      document.font("Helvetica").fontSize(8).fillColor("#252525")
        .text("UTC : " + new Date(point.recorded_at).toISOString())
        .text("Latitude : " + String(Number(point.latitude)) + " | Longitude : " + String(Number(point.longitude)) +
          " | Précision : " + (point.accuracy_m == null ? "non fournie" : String(Number(point.accuracy_m)) + " m"))
        .text("Vitesse : " + (point.speed_mps == null ? "non fournie" : String(Number(point.speed_mps)) + " m/s") +
          " | Cap : " + (point.heading_deg == null ? "non fourni" : String(Number(point.heading_deg)) + "°"))
        .fontSize(6.5).text("JSON exact utilisé pour l'empreinte : " + canonical, { width: 510 })
        .fontSize(8).text("SHA-256 du point : " + point.record_hash, { width: 510 })
        .text("Empreinte précédente : " + (point.previous_hash || "Aucune - premier point"), { width: 510 });
      document.moveDown(0.4);
    }

    const routeEvents = eventGroups.get(deliveryId) || [];
    if (routeEvents.length) {
      addSection("Événements de cette livraison");
      for (const event of routeEvents) {
        if (document.y > document.page.height - document.page.margins.bottom - 35) document.addPage();
        document.font("Helvetica").fontSize(8)
          .text(localDateTime(event.created_at) + " - " + cleanPdfText(event.status) +
            (event.note ? " - " + cleanPdfText(event.note) : ""), { width: 510 });
      }
    }
  }

  document.end();
  return pdf;
}

async function sendReportEmail({ recipient, from, apiKey, pdfBytes, fileName, periodLabel, sha256 }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: "Lama Market - Rapport GPS hebdomadaire - " + periodLabel,
      text: "Le rapport hebdomadaire des parcours GPS est joint à ce message.\nPériode : " +
        periodLabel + "\nSHA-256 du PDF : " + sha256 +
        "\nLe document est également disponible dans l'archive GPS de l'administration.",
      attachments: [{ filename: fileName, content: pdfBytes.toString("base64") }],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || "Échec de l'envoi de l'e-mail.");
  return payload.id || null;
}

export async function generateWeeklyDeliveryRouteReport() {
  const db = getDb();
  const client = await db.connect();
  let locked = false;
  try {
    const lock = await client.query(
      "select pg_try_advisory_lock(hashtext($1)) acquired",
      ["lama-market-weekly-delivery-route-report"],
    );
    locked = Boolean(lock.rows[0]?.acquired);
    if (!locked) return { skipped: true, reason: "report_generation_already_running" };

    const bounds = await client.query(
      `with local_boundary as (
         select date_trunc('day', now() at time zone 'America/Port-au-Prince') local_end
       )
       select
         (local_end - interval '7 days') at time zone 'America/Port-au-Prince' period_start,
         local_end at time zone 'America/Port-au-Prince' period_end
       from local_boundary`,
    );
    const periodStart = bounds.rows[0].period_start;
    const periodEnd = bounds.rows[0].period_end;

    const existing = await client.query(
      "select id,sha256,delivery_count,point_count,email_status from public.weekly_delivery_route_reports where period_start=$1 and period_end=$2",
      [periodStart, periodEnd],
    );
    if (existing.rowCount) {
      return { skipped: true, reason: "report_already_exists", reportId: existing.rows[0].id };
    }

    const pointResult = await client.query(
      `select rp.id,rp.delivery_id,rp.courier_id,rp.latitude,rp.longitude,
         rp.accuracy_m,rp.heading_deg,rp.speed_mps,rp.recorded_at,rp.previous_hash,rp.record_hash,
         d.status delivery_status,o.order_number,cp.display_name courier_name
       from public.delivery_route_points rp
       join public.deliveries d on d.id=rp.delivery_id
       join public.orders o on o.id=d.order_id
       join public.courier_profiles cp on cp.user_id=rp.courier_id
       where rp.recorded_at >= $1 and rp.recorded_at < $2
       order by cp.display_name,o.order_number,rp.recorded_at,rp.id`,
      [periodStart, periodEnd],
    );
    const points = pointResult.rows;
    const deliveryIds = [...new Set(points.map((point) => point.delivery_id))];
    const eventResult = deliveryIds.length
      ? await client.query(
        "select delivery_id,status,note,created_at from public.delivery_events where delivery_id=any($1::uuid[]) order by delivery_id,created_at",
        [deliveryIds],
      )
      : { rows: [] };
    const pdfBytes = await renderRoutePdf({
      periodStart,
      periodEnd,
      points,
      events: eventResult.rows,
    });
    const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
    const fileName = "lama-market-rapport-gps-" + localDateKey(periodEnd) + ".pdf";
    const storageKey = "route-reports/weekly-" + localDateKey(periodEnd) + ".pdf";
    await storeWeeklyRouteReport({ key: storageKey, bytes: pdfBytes, fileName });

    const inserted = await client.query(
      `insert into public.weekly_delivery_route_reports
         (period_start,period_end,storage_key,sha256,delivery_count,point_count)
       values($1,$2,$3,$4,$5,$6)
       on conflict(period_start,period_end) do nothing
       returning id`,
      [periodStart, periodEnd, storageKey, sha256, deliveryIds.length, points.length],
    );
    if (!inserted.rowCount) {
      return { skipped: true, reason: "report_already_created", sha256 };
    }
    const reportId = inserted.rows[0].id;
    const admins = await client.query(
      `select distinct u.id user_id,u.email
       from public.user_roles r
       join neon_auth."user" u on u.id=r.user_id
       where r.role='admin' and r.is_active=true`,
    );

    const emailApiKey = process.env.RESEND_API_KEY;
    const emailFrom = process.env.LAMA_MARKET_FROM_EMAIL;
    let emailStatus = "not_configured";
    let emailRecipientCount = 0;
    const recipients = admins.rows.filter((admin) => admin.email);
    if (emailApiKey && emailFrom && recipients.length) {
      let successCount = 0;
      for (const admin of recipients) {
        try {
          await sendReportEmail({
            recipient: admin.email,
            from: emailFrom,
            apiKey: emailApiKey,
            pdfBytes,
            fileName,
            periodLabel: localDateKey(periodStart) + " - " + localDateKey(periodEnd),
            sha256,
          });
          successCount += 1;
        } catch (error) {
          console.error("Échec de l'envoi du rapport GPS hebdomadaire à un administrateur.", error);
        }
      }
      emailRecipientCount = successCount;
      emailStatus = successCount === recipients.length
        ? "sent"
        : successCount > 0 ? "partial" : "failed";
    }

    const periodLabel = localDateKey(periodStart) + " - " + localDateKey(periodEnd);
    for (const admin of admins.rows) {
      await client.query(
        `insert into public.notifications(user_id,type,title,message,data)
         values($1,'weekly_route_report',$2,$3,$4)`,
        [
          admin.user_id,
          "Rapport GPS hebdomadaire disponible",
          "Le rapport PDF des parcours GPS du " + periodLabel + " est archivé dans l'espace d'administration.",
          { reportId, periodStart, periodEnd, deliveryCount: deliveryIds.length, pointCount: points.length, sha256, emailStatus },
        ],
      );
    }
    await client.query(
      "update public.weekly_delivery_route_reports set email_status=$2,email_recipient_count=$3 where id=$1",
      [reportId, emailStatus, emailRecipientCount],
    );

    return {
      created: true,
      reportId,
      periodStart,
      periodEnd,
      deliveryCount: deliveryIds.length,
      pointCount: points.length,
      sha256,
      emailStatus,
      emailRecipientCount,
    };
  } finally {
    if (locked) {
      await client.query(
        "select pg_advisory_unlock(hashtext($1))",
        ["lama-market-weekly-delivery-route-report"],
      ).catch(() => {});
    }
    client.release();
  }
}
